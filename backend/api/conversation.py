import json
from collections.abc import AsyncIterator
from typing import Any

from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse

from api.schemas import MessageRequest
from core.config import BASE_DIR
from models.form import FormSubmission, QuestionsConfig
from services.conversation_service import get_conversation_service

router = APIRouter(prefix="/api/conversation", tags=["conversation"])

QUESTIONS_CONFIG_PATH = BASE_DIR / "core" / "questions_config.json"

SSE_HEADERS = {
    "Cache-Control": "no-cache",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no",
}

SSE_MEDIA_TYPE = "text/event-stream"


async def _make_sse_generator(events: AsyncIterator[dict[str, Any]]) -> AsyncIterator[str]:
    """把 {"event": ..., "data": ...} 事件流包装为 SSE 文本块。"""
    async for event in events:
        payload = json.dumps(event.get("data"), ensure_ascii=False)
        yield f"event: {event.get('event', 'message')}\ndata: {payload}\n\n"


def _sse_response(events: AsyncIterator[dict[str, Any]]) -> StreamingResponse:
    return StreamingResponse(
        _make_sse_generator(events),
        media_type=SSE_MEDIA_TYPE,
        headers=SSE_HEADERS,
    )


@router.get("/questions", response_model=QuestionsConfig, response_model_exclude_none=True)
async def get_questions() -> QuestionsConfig:
    return QuestionsConfig.model_validate_json(QUESTIONS_CONFIG_PATH.read_text(encoding="utf-8"))


@router.post("/start-stream")
async def start_conversation_stream(form: FormSubmission) -> StreamingResponse:
    """提交表单开始对话，SSE 流式返回开场回复（chunk / done / error）。"""
    service = get_conversation_service()
    return _sse_response(service.start_conversation_stream(form))


@router.post("/continue-stream")
async def continue_conversation_stream(payload: MessageRequest) -> StreamingResponse:
    """接续对话，SSE 流式返回回复（chunk / done / error）。"""
    service = get_conversation_service()
    if not service.started:
        raise HTTPException(status_code=409, detail="对话尚未开始，请先调用 /start-stream")
    return _sse_response(service.continue_conversation_stream(payload.content))


@router.post("/summary")
async def generate_summary() -> StreamingResponse:
    raise HTTPException(status_code=501, detail="生成汇总接口尚未实现")


@router.post("/documents/generate")
async def generate_documents() -> StreamingResponse:
    raise HTTPException(status_code=501, detail="生成文档接口尚未实现")


@router.get("/documents")
async def get_documents() -> None:
    raise HTTPException(status_code=501, detail="获取文档接口尚未实现")
