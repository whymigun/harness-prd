import axios from 'axios'

import type { ChatMessage, QuestionsConfig } from '../types'

export const api = axios.create({
  baseURL: '/api',
  timeout: 15000,
})

export async function getQuestions(): Promise<QuestionsConfig> {
  const { data } = await api.get<QuestionsConfig>('/conversation/questions')
  return data
}

export interface StreamHandlers {
  /** 收到一段增量文本 */
  onChunk: (content: string) => void
  /** 流正常结束，携带完整消息 */
  onDone?: (message: ChatMessage) => void
  /** 服务端返回 error 事件；未提供时抛出异常 */
  onError?: (message: string) => void
  /** 服务端 stage 事件（如双智能体生成阶段），payload 为原始对象 */
  onStage?: (payload: Record<string, unknown>) => void
  /** 服务端 review 事件（如双智能体审核结论），payload 为原始对象 */
  onReview?: (payload: Record<string, unknown>) => void
}

export interface ConversationStreamOptions extends StreamHandlers {
  signal?: AbortSignal
}

export interface DocumentStreamOptions {
  /** 收到一段增量文本 */
  onChunk: (content: string) => void
  /** 服务端返回 error 事件；未提供时抛出异常 */
  onError?: (message: string) => void
  signal?: AbortSignal
}

function handleEventBlock(block: string, handlers: StreamHandlers): void {
  let eventName = 'message'
  const dataLines: string[] = []

  for (const line of block.split(/\r?\n/)) {
    if (!line || line.startsWith(':')) continue
    const colonIndex = line.indexOf(':')
    const field = colonIndex === -1 ? line : line.slice(0, colonIndex)
    let value = colonIndex === -1 ? '' : line.slice(colonIndex + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    if (field === 'event') eventName = value
    else if (field === 'data') dataLines.push(value)
  }

  if (dataLines.length === 0) return

  let payload: Record<string, unknown>
  try {
    payload = JSON.parse(dataLines.join('\n')) as Record<string, unknown>
  } catch {
    return
  }

  if (eventName === 'chunk') {
    if (typeof payload.content === 'string') handlers.onChunk(payload.content)
  } else if (eventName === 'done') {
    if (payload.message) handlers.onDone?.(payload.message as ChatMessage)
  } else if (eventName === 'stage') {
    handlers.onStage?.(payload)
  } else if (eventName === 'review') {
    handlers.onReview?.(payload)
  } else if (eventName === 'error') {
    const text = typeof payload.message === 'string' ? payload.message : '对话生成失败'
    if (handlers.onError) {
      handlers.onError(text)
    } else {
      throw new Error(text)
    }
  }
}

/** 读取 SSE 响应体：TextDecoder 流式解码，按空行切分事件块并分发。 */
export async function readStream(
  response: Response,
  handlers: StreamHandlers,
): Promise<void> {
  if (!response.ok) {
    let detail = `请求失败（HTTP ${response.status}）`
    try {
      const body = (await response.json()) as { detail?: unknown }
      if (typeof body.detail === 'string') detail = body.detail
    } catch {
      // 响应体不是 JSON 时沿用状态码提示
    }
    throw new Error(detail)
  }
  if (!response.body) {
    throw new Error('响应没有可读取的流')
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''

  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let boundary = buffer.indexOf('\n\n')
      while (boundary !== -1) {
        handleEventBlock(buffer.slice(0, boundary), handlers)
        buffer = buffer.slice(boundary + 2)
        boundary = buffer.indexOf('\n\n')
      }
    }
    buffer += decoder.decode()
    if (buffer.trim()) handleEventBlock(buffer, handlers)
  } catch (err) {
    await reader.cancel().catch(() => {})
    throw err
  } finally {
    reader.releaseLock()
  }
}

/** POST 并消费 SSE 响应；返回所有 chunk 拼接的完整文本。 */
async function postSseStream(
  url: string,
  body: unknown,
  handlers: StreamHandlers & { signal?: AbortSignal },
): Promise<string> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: handlers.signal,
  })
  let fullContent = ''
  await readStream(response, {
    onChunk: (content) => {
      fullContent += content
      handlers.onChunk(content)
    },
    onDone: handlers.onDone,
    onError: handlers.onError,
    onStage: handlers.onStage,
    onReview: handlers.onReview,
  })
  return fullContent
}

export async function startConversationStream(
  formData: Record<string, string>,
  handlers: ConversationStreamOptions,
): Promise<void> {
  await postSseStream('/api/conversation/start-stream', formData, handlers)
}

export async function continueConversationStream(
  content: string,
  handlers: ConversationStreamOptions,
): Promise<void> {
  await postSseStream('/api/conversation/continue-stream', { content }, handlers)
}

export interface ClarificationStartRequest {
  requirements_summary: object
  system_prompt_override: string
}

/** 开始 V2 澄清对话：结构化需求摘要 + 自定义系统提示；Promise 结束时流式回复已收完。 */
export async function startClarificationStream(
  payload: ClarificationStartRequest,
  handlers: ConversationStreamOptions,
): Promise<void> {
  await postSseStream('/api/conversation/start-clarification-stream', payload, handlers)
}

export interface SyncSummaryRequest {
  requirements_summary: object
  conversation_history: { role: 'user' | 'assistant'; content: string }[]
}

/** POST JSON 并解析为对象；失败时抛出服务端 detail 或状态码提示。 */
async function postJson(
  url: string,
  body: unknown,
  invalidShapeMessage: string,
): Promise<Record<string, unknown>> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    let detail = `请求失败（HTTP ${response.status}）`
    try {
      const payload = (await response.json()) as { detail?: unknown }
      if (typeof payload.detail === 'string') detail = payload.detail
    } catch {
      // 响应体不是 JSON 时沿用状态码提示
    }
    throw new Error(detail)
  }
  const data: unknown = await response.json().catch(() => null)
  if (typeof data !== 'object' || data === null) {
    throw new Error(invalidShapeMessage)
  }
  return data as Record<string, unknown>
}

/**
 * 基于对话历史回填结构化需求摘要；返回与原结构一致的完整摘要。
 * 走 fetch（非 axios）：LLM 回填耗时可能远超 axios 实例的 15s 超时。
 */
export async function syncSummaryFromConversation(
  payload: SyncSummaryRequest,
): Promise<Record<string, unknown>> {
  const data = await postJson(
    '/api/conversation/sync-summary-from-conversation',
    payload,
    '回填接口返回格式不正确',
  )
  if (!data.requirements_summary || typeof data.requirements_summary !== 'object') {
    throw new Error('回填接口返回格式不正确')
  }
  return data.requirements_summary as Record<string, unknown>
}

export interface RagHit {
  id: string
  source: string
  title: string
  content: string
  score?: number
  reason?: string | null
}

export interface ApiDocsRagRequest {
  prd_content: string
  conversation_history: { role: 'user' | 'assistant'; content: string }[]
}

/** 按 PRD + 对话历史检索相关规范与历史接口示例（后端做词法粗筛 + LLM 精排，耗时十秒级）。 */
export async function retrieveApiDocsRagHits(
  payload: ApiDocsRagRequest,
): Promise<RagHit[]> {
  const data = await postJson(
    '/api/conversation/retrieve-api-docs-rag',
    payload,
    '检索接口返回格式不正确',
  )
  if (!Array.isArray(data.hits)) {
    throw new Error('检索接口返回格式不正确')
  }
  return data.hits as RagHit[]
}

export interface PrdStreamRequest {
  form_answers: string
  project_summary: string
  conversation_summary?: string
  supplementary_requirements?: string
}

export interface ApiDocsStreamRequest extends PrdStreamRequest {
  prd_content: string
}

export interface PromptsStreamRequest extends ApiDocsStreamRequest {
  interface_doc_content: string
}

export interface OptimizeDocumentRequest {
  document_content: string
  instruction: string
}

/** 生成 PRD；Promise 结束时返回完整文档文本。 */
export async function generatePrdStream(
  payload: PrdStreamRequest,
  handlers: DocumentStreamOptions,
): Promise<string> {
  return postSseStream('/api/conversation/generate-prd-stream', payload, handlers)
}

export type PrdGenerationStage = 'writing' | 'reviewing' | 'rewriting' | 'done'

export interface PrdStageEvent {
  stage: PrdGenerationStage
  message?: string
}

export interface PrdReviewIssue {
  section: string
  problem: string
  suggestion: string
}

export interface PrdReviewEvent {
  round: number
  passed: boolean
  issues: PrdReviewIssue[]
}

export interface PrdDualAgentRequest {
  requirements_summary: object
  conversation_history: { role: 'user' | 'assistant'; content: string }[]
}

export interface PrdDualAgentHandlers {
  onChunk: (content: string) => void
  /** 生成阶段变化（writing / reviewing / rewriting / done） */
  onStage?: (event: PrdStageEvent) => void
  /** 每轮审核结论 */
  onReview?: (event: PrdReviewEvent) => void
  onError?: (message: string) => void
  signal?: AbortSignal
}

const PRD_GENERATION_STAGES: PrdGenerationStage[] = ['writing', 'reviewing', 'rewriting', 'done']

/**
 * 双智能体生成 PRD（Writer 初稿 + Review 审核，有问题自动重写）。
 * 重写开始时服务端会从头重放正文：返回的完整文本只保留最后一稿。
 */
export async function generatePrdDualAgentStream(
  payload: PrdDualAgentRequest,
  handlers: PrdDualAgentHandlers,
): Promise<string> {
  const response = await fetch('/api/conversation/generate-prd-dual-agent-stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: handlers.signal,
  })
  let content = ''
  await readStream(response, {
    onChunk: (delta) => {
      content += delta
      handlers.onChunk(delta)
    },
    onStage: (raw) => {
      const stage = raw.stage
      if (typeof stage !== 'string' || !PRD_GENERATION_STAGES.includes(stage as PrdGenerationStage)) {
        return
      }
      if (stage === 'writing' || stage === 'rewriting') content = ''
      handlers.onStage?.({
        stage: stage as PrdGenerationStage,
        message: typeof raw.message === 'string' ? raw.message : undefined,
      })
    },
    onReview: (raw) => {
      if (typeof raw.round !== 'number' || !Array.isArray(raw.issues)) return
      const issues: PrdReviewIssue[] = []
      for (const item of raw.issues) {
        if (typeof item !== 'object' || item === null) continue
        const record = item as Record<string, unknown>
        if (typeof record.problem !== 'string') continue
        issues.push({
          section: typeof record.section === 'string' ? record.section : '',
          problem: record.problem,
          suggestion: typeof record.suggestion === 'string' ? record.suggestion : '',
        })
      }
      handlers.onReview?.({ round: raw.round, passed: raw.passed === true, issues })
    },
    onError: handlers.onError,
  })
  return content
}

/** 生成接口文档；Promise 结束时返回完整文档文本。 */
export async function generateApiDocsStream(
  payload: ApiDocsStreamRequest,
  handlers: DocumentStreamOptions,
): Promise<string> {
  return postSseStream('/api/conversation/generate-api-docs-stream', payload, handlers)
}

/** 生成提示词套件；Promise 结束时返回完整文本。 */
export async function generatePromptsStream(
  payload: PromptsStreamRequest,
  handlers: DocumentStreamOptions,
): Promise<string> {
  return postSseStream('/api/conversation/generate-prompts-stream', payload, handlers)
}

/** 按修改指令优化文档；Promise 结束时返回修改后的完整文本。 */
export async function optimizeDocumentStream(
  payload: OptimizeDocumentRequest,
  handlers: DocumentStreamOptions,
): Promise<string> {
  return postSseStream('/api/conversation/optimize-document-stream', payload, handlers)
}
