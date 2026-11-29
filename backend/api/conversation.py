import json
from collections.abc import AsyncIterator
from typing import Any

from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse

from api.schemas import ChatMessage, MessageRequest
from core.config import BASE_DIR
from models.form import FormSubmission, QuestionsConfig
from services import conversation_service, document_service

router = APIRouter(prefix="/api/conversation", tags=["conversation"])

QUESTIONS_CONFIG_PATH = BASE_DIR / "core" / "questions_config.json"

SSE_HEADERS = {
    "Cache-Control": "no-cache",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no",
}


async def _make_sse_generator(events: AsyncIterator[dict[str, Any]]) -> AsyncIterator[str]:
    """把 {"event": ..., "data": ...} 事件流包装为 SSE 文本块。"""
    async for event in events:
        payload = json.dumps(event.get("data"), ensure_ascii=False)
        yield f"event: {event.get('event', 'message')}\ndata: {payload}\n\n"


@router.get("/questions", response_model=QuestionsConfig, response_model_exclude_none=True)
async def get_questions() -> QuestionsConfig:
    return QuestionsConfig.model_validate_json(QUESTIONS_CONFIG_PATH.read_text(encoding="utf-8"))


@router.post("/start", response_model=ChatMessage)
async def start_conversation(form: FormSubmission) -> ChatMessage:
    raise HTTPException(status_code=501, detail="开始对话接口尚未实现")


@router.post("/messages")
async def send_message(payload: MessageRequest) -> StreamingResponse:
    raise HTTPException(status_code=501, detail="发送消息接口尚未实现")


@router.post("/summary")
async def generate_summary() -> StreamingResponse:
    raise HTTPException(status_code=501, detail="生成汇总接口尚未实现")


@router.post("/documents/generate")
async def generate_documents() -> StreamingResponse:
    raise HTTPException(status_code=501, detail="生成文档接口尚未实现")


@router.get("/documents")
async def get_documents() -> None:
    raise HTTPException(status_code=501, detail="获取文档接口尚未实现")
