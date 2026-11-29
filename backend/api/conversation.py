import json
from collections.abc import AsyncIterator
from typing import Any

from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse

from api.schemas import (
    ApiDocsRagRequest,
    ApiDocsStreamRequest,
    ClarificationStartRequest,
    MessageRequest,
    OptimizeDocumentRequest,
    PrdFromSummaryStreamRequest,
    PrdStreamRequest,
    PromptsStreamRequest,
    SyncSummaryRequest,
)
from core.config import BASE_DIR
from models.form import FormSubmission, QuestionsConfig
from services import document_service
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


async def _document_event_stream(
    chunks: AsyncIterator[str],
    failure_label: str = "文档生成失败",
) -> AsyncIterator[dict[str, Any]]:
    """把文档服务的纯文本增量包装为 chunk / done / error 事件流。"""
    try:
        async for delta in chunks:
            yield {"event": "chunk", "data": {"content": delta}}
    except Exception as exc:
        yield {"event": "error", "data": {"message": f"{failure_label}：{exc}"}}
        return
    yield {"event": "done", "data": {}}


@router.get("/questions", response_model=QuestionsConfig, response_model_exclude_none=True)
async def get_questions() -> QuestionsConfig:
    return QuestionsConfig.model_validate_json(QUESTIONS_CONFIG_PATH.read_text(encoding="utf-8"))


@router.post("/start-stream")
async def start_conversation_stream(form: FormSubmission) -> StreamingResponse:
    """提交表单开始对话，SSE 流式返回开场回复（chunk / done / error）。"""
    service = get_conversation_service()
    return _sse_response(service.start_conversation_stream(form))


@router.post("/start-clarification-stream")
async def start_clarification_stream(
    payload: ClarificationStartRequest,
) -> StreamingResponse:
    """V2 澄清对话：以结构化需求摘要与自定义系统提示开场（chunk / done / error）。"""
    service = get_conversation_service()
    return _sse_response(
        service.start_clarification_stream(
            requirements_summary=payload.requirements_summary,
            system_prompt_override=payload.system_prompt_override,
        )
    )


@router.post("/continue-stream")
async def continue_conversation_stream(payload: MessageRequest) -> StreamingResponse:
    """接续对话，SSE 流式返回回复（chunk / done / error）。"""
    service = get_conversation_service()
    if not service.started:
        raise HTTPException(status_code=409, detail="对话尚未开始，请先调用 /start-stream")
    return _sse_response(service.continue_conversation_stream(payload.content))


@router.post("/generate-prd-stream")
async def generate_prd_stream(payload: PrdStreamRequest) -> StreamingResponse:
    """基于表单答案与项目汇总流式生成 PRD（chunk / done / error）。"""
    chunks = document_service.generate_prd_stream(
        form_answers=payload.form_answers,
        project_summary=payload.project_summary,
        conversation_summary=payload.conversation_summary,
        supplementary_requirements=payload.supplementary_requirements,
    )
    return _sse_response(_document_event_stream(chunks))


@router.post("/generate-prd-from-summary-stream")
async def generate_prd_from_summary_stream(
    payload: PrdFromSummaryStreamRequest,
) -> StreamingResponse:
    """基于结构化需求摘要（+ 可选对话历史）流式生成 PRD（chunk / done / error）。"""
    chunks = document_service.generate_prd_from_summary_stream(
        requirements_summary=payload.requirements_summary,
        conversation_history=[message.model_dump() for message in payload.conversation_history],
    )
    return _sse_response(_document_event_stream(chunks))


@router.post("/generate-prd-dual-agent-stream")
async def generate_prd_dual_agent_stream(
    payload: PrdFromSummaryStreamRequest,
) -> StreamingResponse:
    """双智能体流式生成 PRD：Writer 初稿 + Review 审核，按需重写（stage / review / chunk / done / error）。"""
    return _sse_response(
        document_service.generate_prd_dual_agent_stream(
            requirements_summary=payload.requirements_summary,
            conversation_history=[message.model_dump() for message in payload.conversation_history],
        )
    )


@router.post("/generate-api-docs-stream")
async def generate_api_docs_stream(payload: ApiDocsStreamRequest) -> StreamingResponse:
    """基于已审核 PRD 流式生成接口文档（chunk / done / error）。"""
    chunks = document_service.generate_api_docs_stream(
        form_answers=payload.form_answers,
        project_summary=payload.project_summary,
        prd_content=payload.prd_content,
        conversation_summary=payload.conversation_summary,
        supplementary_requirements=payload.supplementary_requirements,
    )
    return _sse_response(_document_event_stream(chunks))


@router.post("/generate-prompts-stream")
async def generate_prompts_stream(payload: PromptsStreamRequest) -> StreamingResponse:
    """基于已审核 PRD 与接口文档流式生成提示词套件（chunk / done / error）。"""
    chunks = document_service.generate_prompts_stream(
        form_answers=payload.form_answers,
        project_summary=payload.project_summary,
        prd_content=payload.prd_content,
        interface_doc_content=payload.interface_doc_content,
        conversation_summary=payload.conversation_summary,
        supplementary_requirements=payload.supplementary_requirements,
    )
    return _sse_response(_document_event_stream(chunks))


@router.post("/optimize-document-stream")
async def optimize_document_stream(payload: OptimizeDocumentRequest) -> StreamingResponse:
    """按指令局部修改文档并流式返回完整正文（chunk / done / error）。"""
    chunks = document_service.optimize_document_stream(
        document_content=payload.document_content,
        instruction=payload.instruction,
    )
    return _sse_response(_document_event_stream(chunks, failure_label="文档优化失败"))


@router.post("/sync-summary-from-conversation")
async def sync_summary_from_conversation(payload: SyncSummaryRequest) -> dict[str, Any]:
    """基于对话历史回填结构化需求摘要（仅用户明确补充/修正才更新）。"""
    try:
        updated = await document_service.sync_summary_from_conversation(
            requirements_summary=payload.requirements_summary,
            conversation_history=[message.model_dump() for message in payload.conversation_history],
        )
    except ValueError as exc:
        raise HTTPException(status_code=502, detail=f"回填结果解析失败：{exc}") from exc
    return {"requirements_summary": updated}


@router.post("/retrieve-api-docs-rag")
async def retrieve_api_docs_rag(payload: ApiDocsRagRequest) -> dict[str, Any]:
    """按 PRD 与对话历史检索相关规范和历史接口示例（词法粗筛 + LLM 精排）。"""
    hits = await document_service.retrieve_api_docs_rag_hits(
        prd_content=payload.prd_content,
        conversation_history=[message.model_dump() for message in payload.conversation_history],
    )
    return {"hits": hits}


@router.post("/summary")
async def generate_summary() -> StreamingResponse:
    raise HTTPException(status_code=501, detail="生成汇总接口尚未实现")


@router.post("/documents/generate")
async def generate_documents() -> StreamingResponse:
    raise HTTPException(status_code=501, detail="生成文档接口尚未实现")


@router.get("/documents")
async def get_documents() -> None:
    raise HTTPException(status_code=501, detail="获取文档接口尚未实现")
