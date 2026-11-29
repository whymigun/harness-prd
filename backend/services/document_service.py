"""文档服务：PRD / 接口文档 / 提示词套件的生成与优化。

所有生成方法均为异步生成器，通过 LLM astream 逐块产出纯文本增量，
由路由层包装为 SSE 事件；占位符契约与 services/prompts.py 保持一致。
"""

from collections.abc import AsyncIterator

from langchain_core.messages import HumanMessage, SystemMessage

from services.llm_factory import get_llm
from services.prompts import (
    API_DOCS_GENERATION_PROMPT,
    OPTIMIZE_DOCUMENT_PROMPT_TEMPLATE,
    PRD_GENERATION_PROMPT,
    PROMPTS_GENERATION_PROMPT,
)

_GENERATION_TEMPLATES = {
    "prd": PRD_GENERATION_PROMPT,
    "api_docs": API_DOCS_GENERATION_PROMPT,
    "prompts": PROMPTS_GENERATION_PROMPT,
}

_EMPTY_CONVERSATION_SUMMARY = "（无）"
_EMPTY_SUPPLEMENTARY_REQUIREMENTS = "（无补充要求）"

_DOCUMENT_REQUEST = "请按系统提示中的输入与模板，直接输出完整文档正文。"
_OPTIMIZE_REQUEST = "请按【修改指令】修改【文档原文】，直接输出修改后的完整文档正文。"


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


async def _astream_text(system_prompt: str, user_prompt: str) -> AsyncIterator[str]:
    llm = get_llm()
    messages = [SystemMessage(content=system_prompt), HumanMessage(content=user_prompt)]
    async for chunk in llm.astream(messages):
        if isinstance(chunk.content, str) and chunk.content:
            yield chunk.content


async def generate_prd_stream(
    form_answers: str,
    project_summary: str,
    conversation_summary: str = "",
    supplementary_requirements: str = "",
) -> AsyncIterator[str]:
    """基于表单答案与项目汇总流式生成 PRD。"""
    prompt = build_generation_prompt(
        "prd",
        form_answers=form_answers,
        project_summary=project_summary,
        conversation_summary=conversation_summary,
        supplementary_requirements=supplementary_requirements,
    )
    async for delta in _astream_text(prompt, _DOCUMENT_REQUEST):
        yield delta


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
