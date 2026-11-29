"""文档服务：PRD / 接口文档 / 提示词套件的生成与优化。

PRD 使用 skills/prd-generator 包（instructions + references）构建提示词，
支持单智能体直出与双智能体（Writer 初稿 + Review 审核后按需重写）两种方式；
其余文档沿用 services/prompts.py 模板。所有生成方法均为异步生成器，
通过 LLM astream 逐块产出增量，由路由层包装为 SSE 事件。
"""

from collections.abc import AsyncIterator, Mapping, Sequence
import json
from pathlib import Path
import re
from typing import Any

from langchain_core.messages import HumanMessage, SystemMessage

from services.llm_factory import get_llm
from services.prompts import (
    API_DOCS_GENERATION_PROMPT,
    OPTIMIZE_DOCUMENT_PROMPT_TEMPLATE,
    PRD_GENERATION_PROMPT,
    PRD_REVIEW_PROMPT,
    PROMPTS_GENERATION_PROMPT,
    RERANK_API_DOCS_PROMPT,
    SYNC_SUMMARY_PROMPT,
)

_GENERATION_TEMPLATES = {
    "prd": PRD_GENERATION_PROMPT,
    "api_docs": API_DOCS_GENERATION_PROMPT,
    "prompts": PROMPTS_GENERATION_PROMPT,
}

_SKILL_DIR = Path(__file__).resolve().parents[2] / "skills" / "prd-generator"

_EMPTY_CONVERSATION_SUMMARY = "（无）"
_EMPTY_SUPPLEMENTARY_REQUIREMENTS = "（无补充要求）"

_DOCUMENT_REQUEST = "请按系统提示中的输入与模板，直接输出完整文档正文。"
_OPTIMIZE_REQUEST = "请按【修改指令】修改【文档原文】，直接输出修改后的完整文档正文。"
_SYNC_SUMMARY_REQUEST = "请按系统提示中的规则，直接输出回填后的完整 JSON 对象。"
_PRD_FROM_SUMMARY_REQUEST = "请按系统提示中的输入与模板，直接输出完整 PRD 文档正文。"
_PRD_REVIEW_REQUEST = "请按系统提示中的维度与格式，直接输出 JSON 审核结论。"

_PRD_MAX_REWRITES = 2
_MAX_REVIEW_ISSUES = 12
_MAX_ISSUE_CHARS = 200
_MAX_DRAFT_FOR_REWRITE = 16000


def _load_skill_artifact(name: str) -> str:
    """读取 prd-generator skill 包内的资源文件；name 为包内相对路径。"""
    return (_SKILL_DIR / name).read_text(encoding="utf-8")


def build_prd_skill_prompt(
    *,
    form_answers: str,
    project_summary: str,
    conversation_summary: str = "",
    supplementary_requirements: str = "",
) -> str:
    """按 skill 包（instructions + references）拼装 PRD 生成系统提示词。"""
    return "\n\n".join(
        [
            _load_skill_artifact("instructions.md"),
            "# 参考文件\n\n## references/field-schema.json\n\n"
            f"```json\n{_load_skill_artifact('references/field-schema.json')}\n```",
            "## references/prd-template.md\n\n"
            + _load_skill_artifact("references/prd-template.md"),
            "## references/writing-rules.md\n\n"
            + _load_skill_artifact("references/writing-rules.md"),
            "# 本次生成输入\n\n"
            "【表单答案】（「字段：答案」逐行文本，字段按语义对应 field-schema.json）\n\n"
            f"{form_answers}\n\n"
            "【项目汇总（需求基线）】\n\n"
            f"{project_summary}\n\n"
            "【对话阶段小结】\n\n"
            f"{conversation_summary or _EMPTY_CONVERSATION_SUMMARY}\n\n"
            "【补充要求】\n\n"
            f"{supplementary_requirements or _EMPTY_SUPPLEMENTARY_REQUIREMENTS}",
        ]
    )


def get_generation_template(doc_type: str) -> str:
    """按文档类型（prd / api_docs / prompts）取生成模板。"""
    try:
        return _GENERATION_TEMPLATES[doc_type]
    except KeyError:
        raise ValueError(f"未知文档类型：{doc_type}") from None


def build_generation_prompt(
    doc_type: str,
    *,
    form_answers: str,
    project_summary: str,
    conversation_summary: str = "",
    prd_content: str = "",
    interface_doc_content: str = "",
    supplementary_requirements: str = "",
) -> str:
    """把上下文填入对应模板；模板未使用的占位符会被忽略。"""
    template = get_generation_template(doc_type)
    return template.format(
        form_answers=form_answers,
        project_summary=project_summary,
        conversation_summary=conversation_summary or _EMPTY_CONVERSATION_SUMMARY,
        prd_content=prd_content,
        interface_doc_content=interface_doc_content,
        supplementary_requirements=supplementary_requirements or _EMPTY_SUPPLEMENTARY_REQUIREMENTS,
    )


def build_optimize_prompt(document_content: str, instruction: str) -> str:
    """拼装文档局部修改提示词。"""
    return OPTIMIZE_DOCUMENT_PROMPT_TEMPLATE.format(
        document_content=document_content,
        instruction=instruction,
    )


_ROLE_LABELS = {"user": "用户", "assistant": "AI"}


def build_sync_summary_prompt(
    requirements_summary: Mapping[str, Any],
    conversation_history: Sequence[Mapping[str, str]],
) -> str:
    """把当前摘要与对话历史填入回填模板。"""
    summary_text = json.dumps(dict(requirements_summary), ensure_ascii=False, indent=2)
    history_text = (
        "\n\n".join(
            f"{_ROLE_LABELS.get(message.get('role', ''), message.get('role', ''))}："
            f"{message.get('content', '')}"
            for message in conversation_history
        )
        or "（无）"
    )
    return SYNC_SUMMARY_PROMPT.format(
        requirements_summary=summary_text,
        conversation_history=history_text,
    )


def _parse_json_object(text: str) -> dict[str, Any]:
    """从模型输出中截取首个 { 到末个 } 之间的内容并解析为 JSON 对象。"""
    start = text.find("{")
    end = text.rfind("}")
    if start == -1 or end == -1 or end < start:
        raise ValueError("输出中未找到 JSON 对象")
    try:
        parsed = json.loads(text[start : end + 1])
    except json.JSONDecodeError as exc:
        raise ValueError(f"JSON 解析失败：{exc}") from exc
    if not isinstance(parsed, dict):
        raise ValueError("输出不是 JSON 对象")
    return parsed


def _merge_preserving_structure(original: Any, updated: Any) -> Any:
    """以原摘要为骨架合并回填结果：只保留原有字段与原类型，其余取原值。"""
    if isinstance(original, dict):
        if not isinstance(updated, dict):
            return original
        return {
            key: _merge_preserving_structure(value, updated.get(key, value))
            for key, value in original.items()
        }
    if isinstance(original, list):
        return updated if isinstance(updated, list) else original
    if isinstance(updated, (dict, list)):
        return original
    return original if updated is None else updated


async def sync_summary_from_conversation(
    requirements_summary: Mapping[str, Any],
    conversation_history: Sequence[Mapping[str, str]],
) -> dict[str, Any]:
    """基于对话历史回填结构化需求摘要，返回与原结构完全一致的新摘要。"""
    prompt = build_sync_summary_prompt(requirements_summary, conversation_history)
    llm = get_llm()
    response = await llm.ainvoke(
        [SystemMessage(content=prompt), HumanMessage(content=_SYNC_SUMMARY_REQUEST)]
    )
    content = response.content if isinstance(response.content, str) else ""
    parsed = _parse_json_object(content)
    return _merge_preserving_structure(dict(requirements_summary), parsed)


_RAG_CORPUS_PATH = Path(__file__).resolve().parents[1] / "core" / "rag" / "api_docs_corpus.json"
_RAG_CANDIDATE_LIMIT = 6
_RAG_MAX_SELECTED = 4
_RAG_FALLBACK_LIMIT = 3
_RAG_CONTENT_EXCERPT = 100
_MAX_PRD_CHARS = 8000
_MAX_HISTORY_CHARS = 4000
_RERANK_REQUEST = "请按系统提示中的规则，直接输出 JSON 数组。"

_WORD_RE = re.compile(r"[a-z0-9]+(?:[-_][a-z0-9]+)*")
_CJK_RE = re.compile(r"[\u4e00-\u9fff]+")


def _extract_terms(text: str) -> set[str]:
    """提取检索词：ASCII 单词 + 中文单字成词二元组（无需分词依赖）。"""
    lowered = text.lower()
    terms = set(_WORD_RE.findall(lowered))
    for run in _CJK_RE.findall(lowered):
        if len(run) == 1:
            terms.add(run)
        else:
            terms.update(run[index : index + 2] for index in range(len(run) - 1))
    return terms


def _load_rag_corpus() -> list[dict[str, Any]]:
    """读取检索语料；条目缺少非空字符串 id 时跳过。"""
    data = json.loads(_RAG_CORPUS_PATH.read_text(encoding="utf-8"))
    entries = data.get("entries", [])
    if not isinstance(entries, list):
        raise ValueError("api_docs_corpus.json 的 entries 必须是数组")
    return [
        entry
        for entry in entries
        if isinstance(entry, dict) and isinstance(entry.get("id"), str) and entry["id"]
    ]


def _score_rag_entry(entry: Mapping[str, Any], query_terms: set[str]) -> int:
    """加权词法得分：关键词命中 ×3、标题命中 ×2、正文命中 ×1。"""
    keywords = entry.get("keywords", [])
    keyword_terms = _extract_terms(
        " ".join(str(keyword) for keyword in keywords) if isinstance(keywords, list) else ""
    )
    title_terms = _extract_terms(str(entry.get("title", "")))
    content_terms = _extract_terms(str(entry.get("content", "")))
    return (
        3 * len(keyword_terms & query_terms)
        + 2 * len(title_terms & query_terms)
        + len(content_terms & query_terms)
    )


def _truncate(text: str, limit: int) -> str:
    return text if len(text) <= limit else f"{text[:limit]}\n……（内容已截断）"


def _format_rag_candidates(candidates: Sequence[Mapping[str, Any]]) -> str:
    lines = []
    for entry in candidates:
        content = str(entry.get("content", ""))
        excerpt = (
            f"{content[:_RAG_CONTENT_EXCERPT]}……"
            if len(content) > _RAG_CONTENT_EXCERPT
            else content
        )
        lines.append(
            f"{entry.get('id', '')}｜{entry.get('source', '')}｜{entry.get('title', '')}｜{excerpt}"
        )
    return "\n".join(lines)


def _parse_json_array(text: str) -> list[Any]:
    """从模型输出中截取首个 [ 到末个 ] 之间的内容并解析为 JSON 数组。"""
    start = text.find("[")
    end = text.rfind("]")
    if start == -1 or end == -1 or end < start:
        raise ValueError("输出中未找到 JSON 数组")
    try:
        parsed = json.loads(text[start : end + 1])
    except json.JSONDecodeError as exc:
        raise ValueError(f"JSON 解析失败：{exc}") from exc
    if not isinstance(parsed, list):
        raise ValueError("输出不是 JSON 数组")
    return parsed


def _rag_hit(
    entry: Mapping[str, Any],
    score: int,
    reason: str | None,
) -> dict[str, Any]:
    return {
        "id": entry.get("id", ""),
        "source": entry.get("source", ""),
        "title": entry.get("title", ""),
        "content": entry.get("content", ""),
        "score": score,
        "reason": reason,
    }


async def retrieve_api_docs_rag_hits(
    prd_content: str,
    conversation_history: Sequence[Mapping[str, str]],
) -> list[dict[str, Any]]:
    """按 PRD + 对话历史检索相关规范与历史接口示例：词法粗筛候选，再由 LLM 精排。"""
    entries = _load_rag_corpus()
    if not entries:
        return []
    history_text = (
        "\n\n".join(
            f"{_ROLE_LABELS.get(message.get('role', ''), message.get('role', ''))}："
            f"{message.get('content', '')}"
            for message in conversation_history
        )
        or "（无）"
    )
    scored = sorted(
        ((_score_rag_entry(entry, _extract_terms(f"{prd_content}\n{history_text}")), entry) for entry in entries),
        key=lambda pair: pair[0],
        reverse=True,
    )
    candidates = [entry for score, entry in scored if score > 0][:_RAG_CANDIDATE_LIMIT]
    if not candidates:
        return []
    scores = {entry["id"]: score for score, entry in scored}

    prompt = RERANK_API_DOCS_PROMPT.format(
        prd_content=_truncate(prd_content, _MAX_PRD_CHARS),
        conversation_history=_truncate(history_text, _MAX_HISTORY_CHARS),
        candidates=_format_rag_candidates(candidates),
        max_k=_RAG_MAX_SELECTED,
    )
    llm = get_llm()
    try:
        response = await llm.ainvoke(
            [SystemMessage(content=prompt), HumanMessage(content=_RERANK_REQUEST)]
        )
        content = response.content if isinstance(response.content, str) else ""
        selections = _parse_json_array(content)
    except ValueError:
        return [
            _rag_hit(entry, scores.get(entry["id"], 0), None)
            for entry in candidates[:_RAG_FALLBACK_LIMIT]
        ]

    by_id = {entry["id"]: entry for entry in candidates}
    hits: list[dict[str, Any]] = []
    seen: set[str] = set()
    for selection in selections:
        if not isinstance(selection, dict):
            continue
        entry_id = selection.get("id")
        if not isinstance(entry_id, str) or entry_id not in by_id or entry_id in seen:
            continue
        reason = selection.get("reason")
        hits.append(
            _rag_hit(by_id[entry_id], scores.get(entry_id, 0), reason if isinstance(reason, str) else None)
        )
        seen.add(entry_id)
        if len(hits) >= _RAG_MAX_SELECTED:
            break
    return hits


async def _astream_text(system_prompt: str, user_prompt: str) -> AsyncIterator[str]:
    llm = get_llm()
    messages = [SystemMessage(content=system_prompt), HumanMessage(content=user_prompt)]
    async for chunk in llm.astream(messages):
        if isinstance(chunk.content, str) and chunk.content:
            yield chunk.content


def _format_conversation_history(messages: Sequence[Mapping[str, str]]) -> str:
    """把对话历史格式化为「用户：/AI：」逐条文本；为空时返回占位说明。"""
    return (
        "\n\n".join(
            f"{_ROLE_LABELS.get(message.get('role', ''), message.get('role', ''))}："
            f"{message.get('content', '')}"
            for message in messages
        )
        or "（无）"
    )


def _build_prd_from_summary_prompt(
    requirements_summary: Mapping[str, Any],
    conversation_history: Sequence[Mapping[str, str]] = (),
) -> str:
    """按 skill 包（生成指令 + PRD 模板 + 写作规则）拼装「摘要直出 PRD」系统提示词。"""
    summary_text = json.dumps(dict(requirements_summary), ensure_ascii=False, indent=2)
    return "\n\n".join(
        [
            _load_skill_artifact("instructions.md"),
            "## references/prd-template.md\n\n"
            + _load_skill_artifact("references/prd-template.md"),
            "## references/writing-rules.md\n\n"
            + _load_skill_artifact("references/writing-rules.md"),
            "# 本次生成输入\n\n"
            "【结构化需求摘要】（JSON，唯一事实来源；已完成字段校验，直接按模板渲染，"
            "不要再次校验或索要 schema）\n\n"
            f"```json\n{summary_text}\n```\n\n"
            "【对话历史】（仅补充摘要未覆盖的已确认细节；与摘要冲突时以摘要为准；为空则忽略）\n\n"
            f"{_format_conversation_history(conversation_history)}",
            "# 生成约束\n\n"
            "1. 仅使用【结构化需求摘要】与【对话历史】中用户明确提供的信息；"
            "不引入其他来源，不把行业惯例当作用户决定。\n"
            "2. 不编造：不虚构功能、页面、客户、数据、指标、预算、合规要求、上线时间等业务事实，"
            "不添加用户未要求的内容。\n"
            "3. 缺失信息（含摘要中为空或未提供的字段）一律在该处标注「待确认」，"
            "写明缺失内容与影响的章节；只陈述缺失，不附加推荐选型、默认数值或行业惯例。\n"
            "4. 摘要字段缺失不阻断生成：仍按模板输出完整章节，缺失处写「待确认」，"
            "不停止、不索要补充信息。\n"
            "5. 「待确认」是缺失信息的唯一标注，不使用「假设」「建议」等措辞，"
            "也不给出用户未确认的默认值。",
        ]
    )


async def generate_prd_stream(
    form_answers: str,
    project_summary: str,
    conversation_summary: str = "",
    supplementary_requirements: str = "",
) -> AsyncIterator[str]:
    """基于 skill 包与需求基线流式生成 PRD。"""
    prompt = build_prd_skill_prompt(
        form_answers=form_answers,
        project_summary=project_summary,
        conversation_summary=conversation_summary,
        supplementary_requirements=supplementary_requirements,
    )
    async for delta in _astream_text(prompt, _DOCUMENT_REQUEST):
        yield delta


async def generate_prd_from_summary_stream(
    requirements_summary: Mapping[str, Any],
    conversation_history: Sequence[Mapping[str, str]] = (),
) -> AsyncIterator[str]:
    """基于结构化需求摘要（+ 可选对话历史）流式生成 PRD，缺失信息标注「待确认」。"""
    prompt = _build_prd_from_summary_prompt(requirements_summary, conversation_history)
    async for delta in _astream_text(prompt, _PRD_FROM_SUMMARY_REQUEST):
        yield delta


def _format_review_issues(issues: Sequence[Mapping[str, Any]]) -> str:
    lines = []
    for index, issue in enumerate(issues[:_MAX_REVIEW_ISSUES], start=1):
        section = str(issue.get("section", "")).strip() or "未标注章节"
        problem = str(issue.get("problem", "")).strip()[:_MAX_ISSUE_CHARS]
        suggestion = str(issue.get("suggestion", "")).strip()[:_MAX_ISSUE_CHARS]
        lines.append(
            f"{index}. 【{section}】{problem}"
            f"（修订方向：{suggestion or '按审核意见修复'}）"
        )
    return "\n".join(lines)


def _build_prd_rewrite_prompt(
    requirements_summary: Mapping[str, Any],
    conversation_history: Sequence[Mapping[str, str]],
    previous_draft: str,
    issues: Sequence[Mapping[str, Any]],
) -> str:
    """在摘要直出提示词基础上追加审核意见与上一稿，要求输出修订后的完整文档。"""
    base = _build_prd_from_summary_prompt(requirements_summary, conversation_history)
    return (
        f"{base}\n\n# 修订任务\n\n"
        "上一稿未通过审核，审核意见如下：\n\n"
        f"{_format_review_issues(issues)}\n\n"
        f"【上一稿全文】\n\n{_truncate(previous_draft, _MAX_DRAFT_FOR_REWRITE)}\n\n"
        "请输出修订后的完整 PRD 正文：逐条修复上述审核意见，未被指出的部分保持不变；"
        "被指出为编造的内容必须删除或在该处标注「待确认」，不得替换为其他具体细节；"
        "仍须遵守上述生成约束，不得引入新信息。"
    )


def _build_prd_review_prompt(
    requirements_summary: Mapping[str, Any],
    conversation_history: Sequence[Mapping[str, str]],
    prd_content: str,
) -> str:
    return PRD_REVIEW_PROMPT.format(
        requirements_summary=json.dumps(dict(requirements_summary), ensure_ascii=False, indent=2),
        conversation_history=_format_conversation_history(conversation_history),
        prd_content=prd_content,
    )


def _normalize_review_issues(parsed: Mapping[str, Any]) -> list[dict[str, str]]:
    """把审核输出规整为 {section, problem, suggestion} 列表；缺 problem 的条目丢弃。"""
    raw = parsed.get("issues")
    if not isinstance(raw, list):
        return []
    issues: list[dict[str, str]] = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        problem = item.get("problem")
        if not isinstance(problem, str) or not problem.strip():
            continue
        issues.append(
            {
                "section": str(item.get("section") or "").strip() or "未标注章节",
                "problem": problem.strip()[:_MAX_ISSUE_CHARS],
                "suggestion": str(item.get("suggestion") or "").strip()[:_MAX_ISSUE_CHARS],
            }
        )
        if len(issues) >= _MAX_REVIEW_ISSUES:
            break
    return issues


async def _review_prd_draft(
    requirements_summary: Mapping[str, Any],
    conversation_history: Sequence[Mapping[str, str]],
    prd_content: str,
) -> list[dict[str, str]]:
    """审核 PRD 初稿；审核调用或解析失败时返回空列表（视为通过，避免无效重写）。"""
    prompt = _build_prd_review_prompt(requirements_summary, conversation_history, prd_content)
    try:
        llm = get_llm()
        response = await llm.ainvoke(
            [SystemMessage(content=prompt), HumanMessage(content=_PRD_REVIEW_REQUEST)]
        )
        content = response.content if isinstance(response.content, str) else ""
        parsed = _parse_json_object(content)
    except Exception:
        return []
    return _normalize_review_issues(parsed)


async def generate_prd_dual_agent_stream(
    requirements_summary: Mapping[str, Any],
    conversation_history: Sequence[Mapping[str, str]] = (),
) -> AsyncIterator[dict[str, Any]]:
    """双智能体生成 PRD：Writer 产出初稿 → Review 审核 → 有问题自动重写。

    事件流：stage（writing / reviewing / rewriting / done）、review（每轮审核结论）、
    chunk（当前稿的文本增量，重写开始时从头重放）、done / error。
    """
    yield {"event": "stage", "data": {"stage": "writing", "message": "PRD Writer 正在生成初稿"}}

    draft = ""
    issues: list[dict[str, str]] = []
    rewrite_count = 0
    round_no = 0

    while True:
        prompt = (
            _build_prd_from_summary_prompt(requirements_summary, conversation_history)
            if round_no == 0
            else _build_prd_rewrite_prompt(
                requirements_summary, conversation_history, draft, issues
            )
        )
        parts: list[str] = []
        try:
            async for delta in _astream_text(prompt, _PRD_FROM_SUMMARY_REQUEST):
                parts.append(delta)
                yield {"event": "chunk", "data": {"content": delta}}
        except Exception as exc:
            yield {"event": "error", "data": {"message": f"PRD 生成失败：{exc}"}}
            return

        draft = "".join(parts)
        round_no += 1
        yield {
            "event": "stage",
            "data": {"stage": "reviewing", "message": f"PRD Review 正在审核（第 {round_no} 轮）"},
        }
        issues = await _review_prd_draft(requirements_summary, conversation_history, draft)
        yield {
            "event": "review",
            "data": {"round": round_no, "passed": not issues, "issues": issues},
        }

        if not issues or rewrite_count >= _PRD_MAX_REWRITES:
            break
        rewrite_count += 1
        yield {
            "event": "stage",
            "data": {"stage": "rewriting", "message": f"根据修订意见重写（第 {rewrite_count} 轮）"},
        }

    message = "生成完成" if not issues else f"生成完成（仍有 {len(issues)} 条审核意见待处理）"
    yield {"event": "stage", "data": {"stage": "done", "message": message}}
    yield {"event": "done", "data": {}}


async def generate_api_docs_stream(
    form_answers: str,
    project_summary: str,
    prd_content: str,
    conversation_summary: str = "",
    supplementary_requirements: str = "",
) -> AsyncIterator[str]:
    """基于已审核 PRD 流式生成接口文档。"""
    prompt = build_generation_prompt(
        "api_docs",
        form_answers=form_answers,
        project_summary=project_summary,
        conversation_summary=conversation_summary,
        prd_content=prd_content,
        supplementary_requirements=supplementary_requirements,
    )
    async for delta in _astream_text(prompt, _DOCUMENT_REQUEST):
        yield delta


async def generate_prompts_stream(
    form_answers: str,
    project_summary: str,
    prd_content: str,
    interface_doc_content: str,
    conversation_summary: str = "",
    supplementary_requirements: str = "",
) -> AsyncIterator[str]:
    """基于已审核 PRD 与接口文档流式生成提示词套件。"""
    prompt = build_generation_prompt(
        "prompts",
        form_answers=form_answers,
        project_summary=project_summary,
        conversation_summary=conversation_summary,
        prd_content=prd_content,
        interface_doc_content=interface_doc_content,
        supplementary_requirements=supplementary_requirements,
    )
    async for delta in _astream_text(prompt, _DOCUMENT_REQUEST):
        yield delta


async def optimize_document_stream(document_content: str, instruction: str) -> AsyncIterator[str]:
    """按用户指令对文档做局部修改，流式返回修改后的完整正文。"""
    prompt = build_optimize_prompt(document_content, instruction)
    async for delta in _astream_text(prompt, _OPTIMIZE_REQUEST):
        yield delta
