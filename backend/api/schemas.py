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
