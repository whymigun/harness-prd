import { useEffect, useState } from 'react'
import {
  Braces,
  Check,
  Download,
  FileText,
  Loader2,
  Sparkles,
  type LucideIcon,
} from 'lucide-react'

import ChatInput from './components/ChatInput'
import DocumentReview, { type DocumentAction } from './components/DocumentReview'
import FormStep, { type FormValues } from './components/FormStep'
import MessageList from './components/MessageList'
import {
  continueConversationStream,
  generateApiDocsStream,
  generatePrdStream,
  generatePromptsStream,
  getQuestions,
  optimizeDocumentStream,
  startConversationStream,
} from './services/api'
import {
  STEPS,
  type ChatMessage,
  type QuestionConfig,
  type QuestionsConfig,
  type ViewState,
} from './types'
import { downloadFile } from './utils/download'

const SESSION_KEY = 'harness_session'

export interface SessionData {
  viewState: ViewState
  formData: FormValues
  messages: ChatMessage[]
  conversationId: string | null
  prdContent: string
  apiDocsContent: string
  promptsContent: string
}

const EMPTY_SESSION: SessionData = {
  viewState: 'form',
  formData: {},
  messages: [],
  conversationId: null,
  prdContent: '',
  apiDocsContent: '',
  promptsContent: '',
}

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

type DocumentKind = 'prd' | 'apiDocs' | 'prompts'

const DOCUMENT_VIEWS: Record<
  DocumentKind,
  { title: string; generating: ViewState; review: ViewState }
> = {
  prd: {
    title: '产品需求文档（PRD）',
    generating: 'generating-prd',
    review: 'review-prd',
  },
  apiDocs: {
    title: '接口文档',
    generating: 'generating-api-docs',
    review: 'review-api-docs',
  },
  prompts: {
    title: '提示词套件',
    generating: 'generating-prompts',
    review: 'review-prompts',
  },
}

const DOCUMENT_TITLES: Record<DocumentKind, string> = {
  prd: 'PRD',
  apiDocs: '接口文档',
  prompts: '提示词套件',
}

interface DoneDocumentCard {
  kind: DocumentKind
  description: string
  icon: LucideIcon
}

const DONE_DOCUMENTS: DoneDocumentCard[] = [
  { kind: 'prd', description: '需求基线：定位、功能范围与验收标准。', icon: FileText },
  { kind: 'apiDocs', description: '数据模型与接口契约，供联调使用。', icon: Braces },
  { kind: 'prompts', description: '分阶段实施提示词，可直接复制使用。', icon: Sparkles },
]

interface StoredSessionView {
  messages: ChatMessage[]
  conversationId: string | null
  prdContent: string
  apiDocsContent: string
  promptsContent: string
}

const GENERATING_TO_REVIEW: Partial<Record<ViewState, ViewState>> = {
  'generating-prd': 'review-prd',
  'generating-api-docs': 'review-api-docs',
  'generating-prompts': 'review-prompts',
}

function sanitizeFormData(value: unknown): FormValues {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, typeof item === 'string' ? item : '']),
  )
}

function sanitizeMessages(value: unknown): ChatMessage[] {
  if (!Array.isArray(value)) return []
  return value.filter(
    (item): item is ChatMessage =>
      Boolean(item) &&
      typeof item === 'object' &&
      typeof (item as ChatMessage).content === 'string' &&
      ['system', 'user', 'assistant'].includes((item as ChatMessage).role),
  )
}

/** 校验视图状态与已保存数据一致；生成中状态按 §13.9 降级回审核页（内容只保留已提交版本）。 */
function resolveSessionViewState(stored: unknown, view: StoredSessionView): ViewState {
  const hasConversation = view.messages.length > 0 && view.conversationId !== null
  const fallback: ViewState = view.promptsContent
    ? 'review-prompts'
    : view.apiDocsContent
      ? 'review-api-docs'
      : view.prdContent
        ? 'review-prd'
        : hasConversation
          ? 'chatting'
          : 'form'

  if (typeof stored !== 'string' || !(stored in VIEW_STEP_INDEX)) return fallback
  const state = GENERATING_TO_REVIEW[stored as ViewState] ?? (stored as ViewState)
  switch (state) {
    case 'form':
      return 'form'
    case 'chatting':
      return hasConversation ? 'chatting' : fallback
    case 'review-prd':
      return view.prdContent ? 'review-prd' : fallback
    case 'review-api-docs':
      return view.apiDocsContent ? 'review-api-docs' : fallback
    case 'review-prompts':
      return view.promptsContent ? 'review-prompts' : fallback
    case 'done':
      return view.promptsContent ? 'done' : fallback
    default:
      return fallback
  }
}

function saveSession(session: SessionData): void {
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(session))
  } catch {
    // 存储不可用（隐私模式 / 配额不足）时放弃持久化
  }
}

function loadSession(): SessionData {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null')
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const raw = parsed as Record<string, unknown>
      const formData = sanitizeFormData(raw.formData)
      const messages = sanitizeMessages(raw.messages)
      const conversationId =
        typeof raw.conversationId === 'string' && raw.conversationId
          ? raw.conversationId
          : null
      const prdContent = typeof raw.prdContent === 'string' ? raw.prdContent : ''
      const apiDocsContent =
        typeof raw.apiDocsContent === 'string' ? raw.apiDocsContent : ''
      const promptsContent =
        typeof raw.promptsContent === 'string' ? raw.promptsContent : ''
      return {
        viewState: resolveSessionViewState(raw.viewState, {
          messages,
          conversationId,
          prdContent,
          apiDocsContent,
          promptsContent,
        }),
        formData,
        messages,
        conversationId,
        prdContent,
        apiDocsContent,
        promptsContent,
      }
    }
  } catch {
    // 会话数据损坏时从空会话开始
  }
  return EMPTY_SESSION
}

function formatFormAnswers(questions: QuestionsConfig, formData: FormValues): string {
  const format = (question: QuestionConfig): string => {
    const answer = (formData[question.id] ?? '').trim()
    return answer ? `${question.label}：${answer}` : ''
  }
  const base = questions.base_questions.map(format).filter(Boolean)
  const advanced = questions.advanced_questions.map(format).filter(Boolean)
  if (advanced.length === 0) advanced.push('高级问题未回答')
  return [...base, ...advanced].join('\n')
}

/** 汇总生成接口尚未实现，暂以表单答案 + 对话记录组装需求基线。 */
function buildProjectSummary(formAnswers: string, messages: ChatMessage[]): string {
  const transcript = messages
    .filter((message) => message.role !== 'system')
    .map((message) => `${message.role === 'user' ? '用户' : 'AI'}：${message.content}`)
    .join('\n\n')
  const sections = [`## 表单信息\n\n${formAnswers}`]
  if (transcript) sections.push(`## 对话记录（补充信息）\n\n${transcript}`)
  return sections.join('\n\n')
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
  const [initialSession] = useState(loadSession)
  const [viewState, setViewState] = useState<ViewState>(initialSession.viewState)
  const [questions, setQuestions] = useState<QuestionsConfig | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [formData, setFormData] = useState<FormValues>(initialSession.formData)

  const [messages, setMessages] = useState<ChatMessage[]>(initialSession.messages)
  const [conversationId, setConversationId] = useState<string | null>(
    initialSession.conversationId,
  )
  const [streamingContent, setStreamingContent] = useState('')
  const [isStreaming, setIsStreaming] = useState(false)
  const [chatError, setChatError] = useState('')

  const [prdContent, setPrdContent] = useState(initialSession.prdContent)
  const [apiDocsContent, setApiDocsContent] = useState(initialSession.apiDocsContent)
  const [promptsContent, setPromptsContent] = useState(initialSession.promptsContent)
  const [isGenerating, setIsGenerating] = useState(false)
  const [docStreamingContent, setDocStreamingContent] = useState('')
  const [docError, setDocError] = useState('')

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
    saveSession({
      viewState,
      formData,
      messages,
      conversationId,
      prdContent,
      apiDocsContent,
      promptsContent,
    })
  }, [viewState, formData, messages, conversationId, prdContent, apiDocsContent, promptsContent])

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
    if (isStreaming || isGenerating || !questions) return

    const hasUnanswered = [
      ...questions.base_questions,
      ...questions.advanced_questions,
    ].some((q) => q.required && !(formData[q.id] ?? '').trim())
    if (hasUnanswered) return

    setMessages([])
    setStreamingContent('')
    setChatError('')
    setDocError('')
    setDocStreamingContent('')
    setPrdContent('')
    setApiDocsContent('')
    setPromptsContent('')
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
    if (isStreaming || isGenerating) return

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

  /** 仅清空会话与文档数据，保留表单答案（会话失效时带上已填信息重新开始）。 */
  const handleBackToForm = () => {
    setMessages([])
    setConversationId(null)
    setStreamingContent('')
    setIsStreaming(false)
    setChatError('')
    setDocError('')
    setDocStreamingContent('')
    setIsGenerating(false)
    setPrdContent('')
    setApiDocsContent('')
    setPromptsContent('')
    setViewState('form')
  }

  /** 开始新项目：清空全部数据（含表单答案）并回到第一步。 */
  const handleRestart = () => {
    handleBackToForm()
    setFormData({})
  }

  const docHandlers = {
    onChunk: (content: string) => {
      setDocStreamingContent((prev) => prev + content)
    },
  }

  const buildGenerationContext = () => {
    if (!questions) return null
    const formAnswers = formatFormAnswers(questions, formData)
    return {
      form_answers: formAnswers,
      project_summary: buildProjectSummary(formAnswers, messages),
    }
  }

  const setDocumentContent = (kind: DocumentKind, content: string) => {
    if (kind === 'prd') setPrdContent(content)
    else if (kind === 'apiDocs') setApiDocsContent(content)
    else setPromptsContent(content)
  }

  const getDocumentContent = (kind: DocumentKind): string =>
    kind === 'prd' ? prdContent : kind === 'apiDocs' ? apiDocsContent : promptsContent

  /** 内容非空才视为已生成，避免空白文档流转到下游或完成页。 */
  const documentExists = (kind: DocumentKind): boolean =>
    getDocumentContent(kind).trim().length > 0

  /** 串行解锁：生成/重新生成要求直接上游文档非空。 */
  const upstreamReady = (kind: DocumentKind): boolean =>
    kind === 'prd' ? true : kind === 'apiDocs' ? documentExists('prd') : documentExists('apiDocs')

  const goToReview = (kind: DocumentKind) => {
    if (!documentExists(kind)) return
    setViewState(DOCUMENT_VIEWS[kind].review)
  }

  const canEndTask = (): boolean =>
    documentExists('prd') && documentExists('apiDocs') && documentExists('prompts')

  /** 三份文档齐备才允许进入完成页，防止空白文档被标记完成。 */
  const handleEndTask = () => {
    if (!canEndTask()) return
    setViewState('done')
  }

  /** 下载单份文档为 .md；文件名以产品名为前缀，非法字符替换为短横线。 */
  const downloadDocument = (kind: DocumentKind) => {
    if (!documentExists(kind)) return
    const base =
      (formData.product_name ?? '').trim().replace(/[\\/:*?"<>|]/g, '-') || 'harness'
    downloadFile(`${base}-${DOCUMENT_TITLES[kind]}.md`, getDocumentContent(kind))
  }

  const runDocumentStream = async (
    kind: DocumentKind,
    start: () => Promise<string>,
  ) => {
    if (isGenerating || isStreaming) return
    const { generating, review } = DOCUMENT_VIEWS[kind]
    const fallback: ViewState =
      kind === 'prd'
        ? prdContent
          ? 'review-prd'
          : 'chatting'
        : kind === 'apiDocs'
          ? apiDocsContent
            ? 'review-api-docs'
            : 'review-prd'
          : promptsContent
            ? 'review-prompts'
            : 'review-api-docs'

    setViewState(generating)
    setDocStreamingContent('')
    setDocError('')
    setIsGenerating(true)
    try {
      const full = await start()
      setDocumentContent(kind, full)
      setViewState(review)
    } catch (error) {
      // 生成中断/失败：旧内容保留，回滚到生成前页面并提示（§13.9）
      setDocError(errorMessage(error))
      setViewState(fallback)
    } finally {
      setIsGenerating(false)
      setDocStreamingContent('')
    }
  }

  const handleGenerateDocument = (kind: DocumentKind) => {
    if (isGenerating || isStreaming) return
    const context = buildGenerationContext()
    if (!context) return
    if (kind !== 'prd' && !prdContent.trim()) return
    if (kind === 'prompts' && !apiDocsContent.trim()) return

    const start = () => {
      if (kind === 'prd') {
        return generatePrdStream(context, docHandlers)
      }
      if (kind === 'apiDocs') {
        return generateApiDocsStream({ ...context, prd_content: prdContent }, docHandlers)
      }
      return generatePromptsStream(
        {
          ...context,
          prd_content: prdContent,
          interface_doc_content: apiDocsContent,
        },
        docHandlers,
      )
    }

    void runDocumentStream(kind, start)
  }

  const handleGeneratePrd = () => handleGenerateDocument('prd')
  const handleGenerateApiDocs = () => handleGenerateDocument('apiDocs')
  const handleGeneratePrompts = () => handleGenerateDocument('prompts')

  const handleOptimizeDocument = (kind: DocumentKind, instruction: string) => {
    const current = getDocumentContent(kind)
    const text = instruction.trim()
    if (!text || !current.trim() || isGenerating || isStreaming) return
    void runDocumentStream(kind, () =>
      optimizeDocumentStream({ document_content: current, instruction: text }, docHandlers),
    )
  }

  const canGeneratePrd =
    conversationId !== null && messages.some((message) => message.role === 'assistant')

  const displayedMessages: ChatMessage[] = isStreaming
    ? [...messages, { role: 'assistant', content: streamingContent || '正在思考…' }]
    : messages

  const documentKind: DocumentKind | null =
    viewState === 'generating-prd' || viewState === 'review-prd'
      ? 'prd'
      : viewState === 'generating-api-docs' || viewState === 'review-api-docs'
        ? 'apiDocs'
        : viewState === 'generating-prompts' || viewState === 'review-prompts'
          ? 'prompts'
          : null
  const documentConfig = documentKind ? DOCUMENT_VIEWS[documentKind] : null
  const documentGenerating = documentConfig
    ? viewState === documentConfig.generating
    : false

  const buildDocumentActions = (kind: DocumentKind): DocumentAction[] => {
    const regenerate: DocumentAction = {
      label: '重新生成',
      onClick: () => handleGenerateDocument(kind),
      disabled: !upstreamReady(kind),
    }
    if (kind === 'prd') {
      return documentExists('apiDocs')
        ? [
            regenerate,
            {
              label: '查看接口文档',
              variant: 'primary',
              onClick: () => goToReview('apiDocs'),
            },
          ]
        : [
            regenerate,
            {
              label: '通过，生成接口文档',
              variant: 'primary',
              onClick: handleGenerateApiDocs,
              disabled: !documentExists('prd'),
            },
          ]
    }
    if (kind === 'apiDocs') {
      return documentExists('prompts')
        ? [
            regenerate,
            {
              label: '查看提示词套件',
              variant: 'primary',
              onClick: () => goToReview('prompts'),
            },
          ]
        : [
            regenerate,
            {
              label: '通过，生成提示词套件',
              variant: 'primary',
              onClick: handleGeneratePrompts,
              disabled: !documentExists('apiDocs'),
            },
          ]
    }
    return [
      regenerate,
      {
        label: '通过，完成',
        variant: 'primary',
        onClick: handleEndTask,
        disabled: !canEndTask(),
      },
    ]
  }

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
        {viewState !== 'form' && docError && (
          <div className="mb-4 flex items-start justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-600">
            <span className="leading-relaxed">{docError}</span>
            <button
              type="button"
              onClick={() => setDocError('')}
              className="shrink-0 text-xs font-medium underline underline-offset-2 hover:text-red-700"
            >
              关闭
            </button>
          </div>
        )}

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
                  onClick={handleBackToForm}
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
            {canGeneratePrd && (
              <div className="flex items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/60 px-4 py-3">
                <p className="hidden text-xs text-slate-400 sm:block">
                  可继续补充细节；对话与表单将作为生成输入。
                </p>
                <button
                  type="button"
                  onClick={handleGeneratePrd}
                  disabled={isStreaming || isGenerating}
                  className="ml-auto inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-primary-600 px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-primary-700 disabled:cursor-not-allowed disabled:bg-slate-300"
                >
                  <Sparkles className="h-4 w-4" />
                  生成 PRD
                </button>
              </div>
            )}
          </section>
        ) : viewState === 'done' ? (
          <section className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
            <div className="text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-50">
                <Check className="h-6 w-6 text-emerald-600" />
              </div>
              <h2 className="mt-4 text-lg font-semibold text-slate-900">三份文档已全部生成</h2>
              <p className="mt-1.5 text-sm text-slate-500">
                可分别查看或下载为 .md 文件；重新开始会清空当前项目数据。
              </p>
            </div>

            <div className="mt-6 grid gap-3 sm:grid-cols-3">
              {DONE_DOCUMENTS.map(({ kind, description, icon: Icon }) => {
                const exists = documentExists(kind)
                return (
                  <div
                    key={kind}
                    className="flex flex-col rounded-xl border border-slate-200 p-4"
                  >
                    <div className="flex items-center gap-2">
                      <Icon className="h-4 w-4 text-primary-600" />
                      <h3 className="text-sm font-medium text-slate-900">
                        {DOCUMENT_TITLES[kind]}
                      </h3>
                    </div>
                    <p className="mt-1.5 flex-1 text-xs leading-relaxed text-slate-400">
                      {description}
                    </p>
                    <p className="mt-2 text-xs text-slate-400">
                      {exists ? `${getDocumentContent(kind).trim().length} 字符` : '未生成'}
                    </p>
                    <div className="mt-3 flex gap-2">
                      <button
                        type="button"
                        onClick={() => goToReview(kind)}
                        disabled={!exists}
                        className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:text-slate-300"
                      >
                        查看
                      </button>
                      <button
                        type="button"
                        onClick={() => downloadDocument(kind)}
                        disabled={!exists}
                        className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:text-slate-300"
                      >
                        <Download className="h-3.5 w-3.5" />
                        下载
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>

            <div className="mt-6 text-center">
              <button
                type="button"
                onClick={handleRestart}
                className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-primary-700"
              >
                重新开始
              </button>
            </div>
          </section>
        ) : documentKind && documentConfig ? (
          <DocumentReview
            title={documentConfig.title}
            content={getDocumentContent(documentKind)}
            streamingContent={docStreamingContent}
            status={documentGenerating ? 'generating' : 'ready'}
            onChange={(value) => setDocumentContent(documentKind, value)}
            onOptimize={(instruction) => handleOptimizeDocument(documentKind, instruction)}
            actions={documentGenerating ? [] : buildDocumentActions(documentKind)}
          />
        ) : null}
      </main>
    </div>
  )
}

export default App
