"""对话接口的请求 / 响应模型。"""

from typing import Any, Literal

from pydantic import BaseModel, Field


class MessageRequest(BaseModel):
    """用户在对话中发送的一条消息。"""

    content: str = Field(min_length=1)


class ClarificationStartRequest(BaseModel):
    """V2 澄清对话开始请求：结构化需求摘要 + 自定义系统提示。"""

    requirements_summary: dict[str, Any]
    system_prompt_override: str = Field(min_length=1)


class ChatMessage(BaseModel):
    """对话中的一条消息。"""

    role: Literal["user", "assistant"]
    content: str


class SyncSummaryRequest(BaseModel):
    """结构化需求摘要回填请求：当前摘要 + 对话历史。"""

    requirements_summary: dict[str, Any]
    conversation_history: list[ChatMessage] = Field(default_factory=list)


class ApiDocsRagRequest(BaseModel):
    """接口文档 RAG 检索请求：PRD 内容 + 对话历史。"""

    prd_content: str = Field(min_length=1)
    conversation_history: list[ChatMessage] = Field(default_factory=list)


class PrdFromSummaryStreamRequest(BaseModel):
    """PRD 流式生成请求（结构化需求摘要 + 可选对话历史）。"""

    requirements_summary: dict[str, Any]
    conversation_history: list[ChatMessage] = Field(default_factory=list)


class PrdStreamRequest(BaseModel):
    """PRD 流式生成请求。"""

    form_answers: str = Field(min_length=1)
    project_summary: str = Field(min_length=1)
    conversation_summary: str = ""
    supplementary_requirements: str = ""


class ApiDocsStreamRequest(PrdStreamRequest):
    """接口文档流式生成请求（基于 PRD）。"""

    prd_content: str = Field(min_length=1)


class PromptsStreamRequest(ApiDocsStreamRequest):
    """提示词套件流式生成请求（基于 PRD 与接口文档）。"""

    interface_doc_content: str = Field(min_length=1)


class OptimizeDocumentRequest(BaseModel):
    """文档局部修改请求。"""

    document_content: str = Field(min_length=1)
    instruction: str = Field(min_length=1)
