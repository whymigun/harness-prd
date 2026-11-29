"""对话接口的请求 / 响应模型。"""

from typing import Literal

from pydantic import BaseModel, Field


class MessageRequest(BaseModel):
    """用户在对话中发送的一条消息。"""

    content: str = Field(min_length=1)


class ChatMessage(BaseModel):
    """对话中的一条消息。"""

    role: Literal["user", "assistant"]
    content: str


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
