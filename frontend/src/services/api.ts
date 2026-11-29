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
}

export interface ConversationStreamOptions extends StreamHandlers {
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

export async function startConversationStream(
  formData: Record<string, string>,
  handlers: ConversationStreamOptions,
): Promise<void> {
  const response = await fetch('/api/conversation/start-stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(formData),
    signal: handlers.signal,
  })
  await readStream(response, handlers)
}

export async function continueConversationStream(
  content: string,
  handlers: ConversationStreamOptions,
): Promise<void> {
  const response = await fetch('/api/conversation/continue-stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content }),
    signal: handlers.signal,
  })
  await readStream(response, handlers)
}
