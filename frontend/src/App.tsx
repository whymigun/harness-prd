import { useEffect, useState } from 'react'
import { Check, Loader2 } from 'lucide-react'

import ChatInput from './components/ChatInput'
import FormStep, { type FormValues } from './components/FormStep'
import MessageList from './components/MessageList'
import {
  continueConversationStream,
  getQuestions,
  startConversationStream,
} from './services/api'
import { STEPS, type ChatMessage, type QuestionsConfig, type ViewState } from './types'

const STORAGE_KEY = 'harness_form_data'
const MESSAGES_KEY = 'harness_messages'
const CONVERSATION_KEY = 'harness_conversation_id'

const VIEW_STEP_INDEX: Record<ViewState, number> = {
  form: 0,
  chatting: 1,
  'generating-prd': 2,
  'review-prd': 2,
  'generating-api-docs': 3,
  'review-api-docs': 3,
  'generating-prompts': 4,
  'review-prompts': 4,
  done: STEPS.length,
}

function loadStoredValues(): FormValues {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return Object.fromEntries(
        Object.entries(parsed).map(([key, value]) => [
          key,
          typeof value === 'string' ? value : '',
        ]),
      )
    }
  } catch {
    // 本地缓存损坏时从空表单开始
  }
  return {}
}

function loadStoredMessages(): ChatMessage[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(MESSAGES_KEY) ?? '[]')
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (item): item is ChatMessage =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as ChatMessage).content === 'string' &&
          ['system', 'user', 'assistant'].includes((item as ChatMessage).role),
      )
    }
  } catch {
    // 本地缓存损坏时从空对话开始
  }
  return []
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : '请求失败，请稍后重试'
}

function friendlyChatError(message: string): string {
  return message.includes('对话尚未开始')
    ? '会话已失效（后端可能已重启），请返回表单重新开始'
    : message
}

function StepProgress({ viewState }: { viewState: ViewState }) {
  const activeIndex = VIEW_STEP_INDEX[viewState]

  return (
    <ol className="flex items-center gap-2 sm:gap-0">
      {STEPS.map((step, index) => {
        const completed = index < activeIndex
        const current = index === activeIndex
        return (
          <li
            key={step.id}
            className={`flex items-center ${index > 0 ? 'sm:min-w-0 sm:flex-1' : ''}`}
          >
            {index > 0 && (
              <span
                className={`mx-2 hidden h-px flex-1 sm:block ${
                  index <= activeIndex ? 'bg-primary-500' : 'bg-slate-200'
                }`}
              />
            )}
            <span className="flex shrink-0 items-center gap-1.5">
              <span
                className={`flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-medium ${
                  completed
                    ? 'bg-primary-600 text-white'
                    : current
                      ? 'border-2 border-primary-500 text-primary-600'
                      : 'border border-slate-300 text-slate-400'
                }`}
              >
                {completed ? <Check className="h-3 w-3" /> : index + 1}
              </span>
              <span
                className={`whitespace-nowrap text-xs ${
                  current ? '' : 'hidden sm:inline'
                } ${
                  current
                    ? 'font-medium text-primary-700'
                    : completed
                      ? 'text-slate-600'
                      : 'text-slate-400'
                }`}
              >
                {step.label}
              </span>
            </span>
          </li>
        )
      })}
    </ol>
  )
}

function App() {
  const [viewState, setViewState] = useState<ViewState>(() =>
    loadStoredMessages().length > 0 && localStorage.getItem(CONVERSATION_KEY)
      ? 'chatting'
      : 'form',
  )
  const [questions, setQuestions] = useState<QuestionsConfig | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [formData, setFormData] = useState<FormValues>(loadStoredValues)

  const [messages, setMessages] = useState<ChatMessage[]>(loadStoredMessages)
  const [conversationId, setConversationId] = useState<string | null>(() =>
    localStorage.getItem(CONVERSATION_KEY),
  )
  const [streamingContent, setStreamingContent] = useState('')
  const [isStreaming, setIsStreaming] = useState(false)
  const [chatError, setChatError] = useState('')

  useEffect(() => {
    getQuestions()
      .then((config) => {
        setQuestions(config)
        setLoadError('')
      })
      .catch(() => {
        setLoadError('加载问题配置失败，请确认后端服务已在 127.0.0.1:8000 启动后刷新页面')
      })
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(formData))
  }, [formData])

  useEffect(() => {
    localStorage.setItem(MESSAGES_KEY, JSON.stringify(messages))
  }, [messages])

  useEffect(() => {
    if (conversationId) {
      localStorage.setItem(CONVERSATION_KEY, conversationId)
    } else {
      localStorage.removeItem(CONVERSATION_KEY)
    }
  }, [conversationId])

  const streamHandlers = {
    onChunk: (content: string) => {
      setStreamingContent((prev) => prev + content)
    },
    onDone: (message: ChatMessage) => {
      setMessages((prev) => [...prev, message])
      setStreamingContent('')
      setIsStreaming(false)
    },
    onError: (message: string) => {
      setStreamingContent('')
      setChatError(message)
      setIsStreaming(false)
    },
  }

  const handleChange = (id: string, value: string) => {
    setFormData((prev) => ({ ...prev, [id]: value }))
  }

  const handleStartConversation = async () => {
    if (isStreaming || !questions) return

    const hasUnanswered = [
      ...questions.base_questions,
      ...questions.advanced_questions,
    ].some((q) => q.required && !(formData[q.id] ?? '').trim())
    if (hasUnanswered) return

    setMessages([])
    setStreamingContent('')
    setChatError('')
    setConversationId(crypto.randomUUID())
    setViewState('chatting')
    setIsStreaming(true)

    try {
      await startConversationStream(formData, streamHandlers)
    } catch (error) {
      setChatError(errorMessage(error))
    } finally {
      setIsStreaming(false)
    }
  }

  const handleSendMessage = async (content: string) => {
    if (isStreaming) return

    setChatError('')
    setMessages((prev) => [...prev, { role: 'user', content }])
    setStreamingContent('')
    setIsStreaming(true)

    try {
      await continueConversationStream(content, streamHandlers)
    } catch (error) {
      setChatError(errorMessage(error))
    } finally {
      setIsStreaming(false)
    }
  }

  const resetConversation = () => {
    setMessages([])
    setConversationId(null)
    setStreamingContent('')
    setChatError('')
    setIsStreaming(false)
    setViewState('form')
  }

  const currentStepLabel =
    STEPS[Math.min(VIEW_STEP_INDEX[viewState], STEPS.length - 1)].label

  const displayedMessages: ChatMessage[] = isStreaming
    ? [...messages, { role: 'assistant', content: streamingContent || '正在思考…' }]
    : messages

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-3xl px-4 pt-4">
          <div className="flex items-baseline gap-3">
            <h1 className="text-lg font-semibold text-slate-900">Harness</h1>
            <p className="text-sm text-slate-400">填写产品信息，生成 PRD</p>
          </div>
          <nav aria-label="步骤进度" className="mt-4 overflow-x-auto pb-4">
            <StepProgress viewState={viewState} />
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-8">
        {viewState === 'form' ? (
          <>
            {loading && (
              <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin" />
                正在加载问题配置…
              </div>
            )}

            {!loading && loadError && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-600">
                {loadError}
              </div>
            )}

            {!loading && questions && (
              <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                <h2 className="mb-6 text-base font-semibold text-slate-900">产品需求信息</h2>
                <FormStep
                  questions={questions}
                  values={formData}
                  onChange={handleChange}
                  onSubmit={handleStartConversation}
                />
              </section>
            )}
          </>
        ) : viewState === 'chatting' ? (
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            {chatError && (
              <div className="flex items-start justify-between gap-3 border-b border-red-200 bg-red-50 px-4 py-2.5 text-xs leading-relaxed text-red-600">
                <span>{friendlyChatError(chatError)}</span>
                <button
                  type="button"
                  onClick={resetConversation}
                  className="shrink-0 font-medium underline underline-offset-2 hover:text-red-700"
                >
                  返回表单重新开始
                </button>
              </div>
            )}
            <div className="h-[60vh] min-h-[320px]">
              <MessageList messages={displayedMessages} />
            </div>
            <div className="border-t border-slate-200 p-3">
              <ChatInput onSend={handleSendMessage} loading={isStreaming} />
            </div>
          </section>
        ) : (
          <section className="rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center">
            <p className="text-sm font-medium text-slate-600">{currentStepLabel}</p>
            <p className="mt-1.5 text-xs text-slate-400">
              当前状态 {viewState} · 该步骤功能开发中
            </p>
          </section>
        )}
      </main>
    </div>
  )
}

export default App
