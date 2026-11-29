"""对话服务：会话状态、模型调用与流式输出。

会话状态存于进程内存（单进程约束，见 spec §16.3）；流式事件为
{"event": "chunk" | "done" | "error", "data": {...}}，由 API 层包装为 SSE。
"""

import json
from collections.abc import AsyncIterator, Iterable, Mapping, Sequence
from functools import lru_cache
from typing import Any

from langchain_core.language_models import BaseChatModel
from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, SystemMessage

from core.config import BASE_DIR
from models.form import FormSubmission, QuestionsConfig
from services.llm_factory import get_llm
from services.prompts import SYSTEM_PROMPT

QUESTIONS_CONFIG_PATH = BASE_DIR / "core" / "questions_config.json"

OPENING_TRIGGER = (
    "（用户已提交项目表单。请按约定开场：先用 1–2 句复述你对产品的理解，再开始提问。）"
)

CLARIFICATION_OPENING_TRIGGER = (
    "（用户已提交结构化需求摘要。请按约定开场：先简短复述你对需求的理解，再提出 1–3 个关键澄清问题。）"
)


@lru_cache(maxsize=1)
def _questions_config() -> QuestionsConfig:
    return QuestionsConfig.model_validate_json(
        QUESTIONS_CONFIG_PATH.read_text(encoding="utf-8")
    )


def format_form_data(form_data: Mapping[str, Any]) -> str:
    """将表单字典按题目顺序转为「label：答案」的易读文本。

    基础题逐行输出；高级题仅输出已答项，存在未答项时追加一句说明。
    """
    config = _questions_config()
    lines: list[str] = []
    for question in config.base_questions:
        lines.append(f"{question.label}：{form_data.get(question.id, '')}")
    unanswered: list[str] = []
    for question in config.advanced_questions:
        answer = str(form_data.get(question.id) or "").strip()
        if answer:
            lines.append(f"{question.label}：{answer}")
        else:
            unanswered.append(question.label)
    if unanswered:
        note = (
            "（高级问题未回答）"
            if len(unanswered) == len(config.advanced_questions)
            else "（其余高级问题未回答）"
        )
        lines.append(note)
    return "\n".join(lines)


def _build_lc_messages(
    system_text: str,
    history: Sequence[Mapping[str, str]],
    opening_trigger: str = OPENING_TRIGGER,
) -> list[BaseMessage]:
    """把系统上下文与前端格式（{role, content}）的历史转换为 LangChain 消息。"""
    messages: list[BaseMessage] = [SystemMessage(content=system_text)]
    if not history:
        messages.append(HumanMessage(content=opening_trigger))
        return messages
    for item in history:
        content = str(item.get("content", ""))
        if item.get("role") == "assistant":
            messages.append(AIMessage(content=content))
        else:
            messages.append(HumanMessage(content=content))
    return messages


def _content_text(content: str | list[Any]) -> str:
    """提取消息的纯文本内容，兼容内容块列表形态。"""
    if isinstance(content, str):
        return content
    parts: list[str] = []
    for block in content:
        if isinstance(block, str):
            parts.append(block)
        elif isinstance(block, Mapping) and block.get("type") == "text":
            parts.append(str(block.get("text", "")))
    return "".join(parts)


def _serialize_messages(messages: Iterable[BaseMessage]) -> list[dict[str, str]]:
    """把 LangChain 消息转回前端使用的 {role, content} 列表，跳过系统消息。"""
    serialized: list[dict[str, str]] = []
    for message in messages:
        if isinstance(message, AIMessage):
            serialized.append(
                {"role": "assistant", "content": _content_text(message.content)}
            )
        elif isinstance(message, HumanMessage):
            serialized.append({"role": "user", "content": _content_text(message.content)})
    return serialized


class ConversationService:
    """维护单个进行中对话的会话状态并产出流式回复。"""

    def __init__(self, llm: BaseChatModel | None = None) -> None:
        self._llm = llm or get_llm()
        self._system_text = ""
        self._history: list[dict[str, str]] = []

    @property
    def started(self) -> bool:
        return bool(self._system_text)

    async def start_conversation_stream(
        self, form: FormSubmission
    ) -> AsyncIterator[dict[str, Any]]:
        """开始新对话：注入表单上下文并流式生成开场回复。"""
        form_text = format_form_data(form.model_dump())
        self._system_text = f"{SYSTEM_PROMPT}\n\n【项目表单答案】\n{form_text}"
        self._history = []
        async for event in self._stream_reply():
            yield event

    async def start_clarification_stream(
        self,
        requirements_summary: Mapping[str, Any],
        system_prompt_override: str,
    ) -> AsyncIterator[dict[str, Any]]:
        """V2 澄清对话：以自定义系统提示与结构化需求摘要开始新对话。"""
        summary_text = json.dumps(requirements_summary, ensure_ascii=False, indent=2)
        self._system_text = f"{system_prompt_override}\n\n【结构化需求摘要】\n{summary_text}"
        self._history = []
        async for event in self._stream_reply(CLARIFICATION_OPENING_TRIGGER):
            yield event

    async def continue_conversation_stream(
        self, content: str
    ) -> AsyncIterator[dict[str, Any]]:
        """接续对话：记录用户消息并流式生成回复。"""
        if not self.started:
            raise RuntimeError("对话尚未开始，请先调用 start_conversation_stream")
        self._history.append({"role": "user", "content": content})
        async for event in self._stream_reply():
            yield event

    async def _stream_reply(
        self, opening_trigger: str = OPENING_TRIGGER
    ) -> AsyncIterator[dict[str, Any]]:
        lc_messages = _build_lc_messages(self._system_text, self._history, opening_trigger)
        chunks: list[str] = []
        try:
            async for chunk in self._llm.astream(lc_messages):
                text = _content_text(chunk.content)
                if not text:
                    continue
                chunks.append(text)
                yield {"event": "chunk", "data": {"content": text}}
        except Exception as exc:
            yield {"event": "error", "data": {"message": f"模型调用失败：{exc}"}}
            return
        full_text = "".join(chunks)
        self._history.append({"role": "assistant", "content": full_text})
        final_message = _serialize_messages([AIMessage(content=full_text)])[0]
        yield {"event": "done", "data": {"message": final_message}}


_service: ConversationService | None = None


def get_conversation_service() -> ConversationService:
    """获取进程内单例会话服务（单进程部署约束）。"""
    global _service
    if _service is None:
        _service = ConversationService()
    return _service
