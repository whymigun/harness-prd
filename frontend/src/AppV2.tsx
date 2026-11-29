import { useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'

import DocumentReview from './components/DocumentReview'
import RagHitsPanel from './components/RagHitsPanel'
import SummaryDiffPanel from './components/SummaryDiffPanel'
import {
  continueConversationStream,
  generateApiDocsStream,
  generatePrdDualAgentStream,
  retrieveApiDocsRagHits,
  startClarificationStream,
  syncSummaryFromConversation,
} from './services/api'
import type { RagHit } from './services/api'
import type { ChatMessage } from './types'
import { diffSummary, type SummaryDiffItem } from './utils/summaryDiff'

const PLATFORMS = ['网页应用', '微信小程序', 'App', 'CLI']
const AUTH_OPTIONS = ['需要登录', '不需要登录']
const STORAGE_OPTIONS = ['需要数据库', '不需要数据库']

const CLARIFICATION_SYSTEM_PROMPT = `你是 Harness 的澄清对话助手，一位资深产品经理，专注补齐结构化需求摘要。

你的任务只有澄清、补充、确认与纠偏：对照结构化需求摘要，找出缺失、模糊、矛盾或不可验收的部分，通过对话补齐。

规则：
1. 每次只提 1–3 个关键问题，优先附推荐选项或默认值，降低回答成本。
2. 绝不生成 PRD 或任何完整文档；不写长篇输出。
3. 用户回答后先简短确认，再进入下一组问题；已明确的信息不重复询问。
4. 信息足够时，只提示「可以点击生成 PRD」，不再提出新问题。

全程使用中文。`

const controlBase =
  'w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 transition-colors placeholder:text-slate-400 focus:outline-none focus:ring-2'

function controlClass(hasError: boolean) {
  return `${controlBase} ${
    hasError
      ? 'border-red-400 focus:border-red-500 focus:ring-red-400/30'
      : 'border-slate-300 focus:border-primary-500 focus:ring-primary-500/30'
  }`
}

type BlockId = 'product' | 'features' | 'tech' | 'constraints'

interface StructuredFormValues {
  product_name: string
  platform: string
  product_goal: string
  target_users: string
  mvp_features: string
  v2_features: string
  ui_pages: string
  key_interactions: string
  auth: string
  storage: string
  frontend_stack: string
  backend_stack: string
  deployment: string
  llm_usage: string
  security: string
  performance: string
  usability: string
  in_scope: string
  out_of_scope: string
}

const INITIAL_VALUES: StructuredFormValues = {
  product_name: '',
  platform: '',
  product_goal: '',
  target_users: '',
  mvp_features: '',
  v2_features: '',
  ui_pages: '',
  key_interactions: '',
  auth: '',
  storage: '',
  frontend_stack: '',
  backend_stack: '',
  deployment: '',
  llm_usage: '',
  security: '',
  performance: '',
  usability: '',
  in_scope: '',
  out_of_scope: '',
}

export interface MvpFeature {
  name: string
  description: string
  user_value: string
}

export interface UiPage {
  name: string
  modules: string[]
  notes: string
}

/** 字段名与 skills/prd-generator/references/field-schema.json 对齐；schema 未覆盖的录入项归入 technical_constraints 与扩展键。 */
export interface RequirementsSummary {
  product_name: string
  product_goal: string
  target_users: string[]
  platform: string
  mvp_features: MvpFeature[]
  v2_features: string[]
  ui_pages: UiPage[]
  technical_constraints: {
    auth: string
    storage: string
    frontend: string
    backend: string
    deployment: string
    llm_usage: string
  }
  key_interactions: string
  non_functional: { security: string; performance: string; usability: string }
  scope: { in_scope: string; out_of_scope: string }
}

/** 多行文本按 \n 分割为列表，去空白行。 */
function parseList(value: string): string[] {
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
}

function splitCells(line: string): string[] {
  return line.split('｜').map((cell) => cell.trim())
}

/** MVP 功能：每行「功能名｜描述｜用户价值」。 */
function parseMvpFeatures(value: string): MvpFeature[] {
  return parseList(value).map((line) => {
    const [name = '', description = '', userValue = ''] = splitCells(line)
    return { name, description, user_value: userValue }
  })
}

/** 页面结构：每行「页面名｜模块1,模块2｜备注」。 */
function parsePages(value: string): UiPage[] {
  return parseList(value).map((line) => {
    const [name = '', modules = '', notes = ''] = splitCells(line)
    return {
      name,
      modules: modules
        .split(',')
        .map((module) => module.trim())
        .filter(Boolean),
      notes,
    }
  })
}

/** 表单值 → 与 field-schema.json 对齐的完整结构化摘要。 */
function buildRequirementsSummary(values: StructuredFormValues): RequirementsSummary {
  return {
    product_name: values.product_name.trim(),
    product_goal: values.product_goal.trim(),
    target_users: parseList(values.target_users),
    platform: values.platform,
    mvp_features: parseMvpFeatures(values.mvp_features),
    v2_features: parseList(values.v2_features),
    ui_pages: parsePages(values.ui_pages),
    technical_constraints: {
      auth: values.auth,
      storage: values.storage,
      frontend: values.frontend_stack.trim(),
      backend: values.backend_stack.trim(),
      deployment: values.deployment.trim(),
      llm_usage: values.llm_usage.trim(),
    },
    key_interactions: values.key_interactions.trim(),
    non_functional: {
      security: values.security.trim(),
      performance: values.performance.trim(),
      usability: values.usability.trim(),
    },
    scope: {
      in_scope: values.in_scope.trim(),
      out_of_scope: values.out_of_scope.trim(),
    },
  }
}

/** 返回不符合单行格式的从 1 开始的行号（仅统计非空行）。 */
function findInvalidLineNumbers(
  value: string,
  validate: (cells: string[]) => boolean,
): number[] {
  const invalid: number[] = []
  parseList(value).forEach((line, index) => {
    if (!validate(splitCells(line))) invalid.push(index + 1)
  })
  return invalid
}

const isValidFeatureLine = (cells: string[]): boolean =>
  cells.length >= 2 && Boolean(cells[0]) && Boolean(cells[1])

const isValidPageLine = (cells: string[]): boolean =>
  cells.length >= 2 &&
  Boolean(cells[0]) &&
  cells[1]
    .split(',')
    .some((module) => module.trim().length > 0)

/** 「不在范围内」与「在范围内」重复的条目。 */
function findScopeOverlap(inScope: string, outOfScope: string): string[] {
  const inLines = new Set(parseList(inScope))
  return [...new Set(parseList(outOfScope).filter((line) => inLines.has(line)))]
}

/** 结构化摘要 → 「字段：答案」逐行文本（generate-prd-stream 的 form_answers）。 */
function formatSummaryAnswers(summary: RequirementsSummary): string {
  const mvp = summary.mvp_features
    .map(
      (feature) =>
        `${feature.name}（${feature.description}${feature.user_value ? `，价值：${feature.user_value}` : ''}）`,
    )
    .join('；')
  return [
    `产品名称：${summary.product_name || '（未填写）'}`,
    `核心目标：${summary.product_goal || '（未填写）'}`,
    `目标用户：${summary.target_users.join('、') || '（未填写）'}`,
    `平台：${summary.platform || '（未填写）'}`,
    `MVP 功能：${mvp || '（未填写）'}`,
  ].join('\n')
}

/** 澄清对话记录 → 回填接口的 conversation_history（仅 user / assistant，去掉空回复）。 */
function toConversationHistory(messages: ChatMessage[]) {
  return messages
    .filter((message) => message.role !== 'system' && message.content.trim())
    .map((message) => ({
      role: message.role === 'user' ? ('user' as const) : ('assistant' as const),
      content: message.content.trim(),
    }))
}

/** 澄清对话记录 → 带角色标签的纯文本（作为生成 PRD 的对话阶段小结）。 */
function formatConversationSummary(messages: ChatMessage[]): string {
  return messages
    .filter((message) => message.role !== 'system' && message.content.trim())
    .map((message) => `${message.role === 'user' ? '用户' : 'AI'}：${message.content.trim()}`)
    .join('\n\n')
}

type PrdPhase = 'idle' | 'syncing' | 'diff' | 'generating'

type PrdGenerationStage = 'idle' | 'writing' | 'reviewing' | 'rewriting' | 'done'

const PRD_STAGE_TEXT: Record<'writing' | 'reviewing' | 'rewriting', string> = {
  writing: '正在生成初稿…',
  reviewing: '正在审核…',
  rewriting: '正在重写…',
}

type ApiDocsPhase = 'idle' | 'retrieving' | 'confirm' | 'generating'

interface TextFieldProps {
  id: keyof StructuredFormValues
  label: string
  value: string
  placeholder: string
  error?: string
  required?: boolean
  rows?: number
  onChange: (id: keyof StructuredFormValues, value: string) => void
}

function TextField({
  id,
  label,
  value,
  placeholder,
  error,
  required,
  rows,
  onChange,
}: TextFieldProps) {
  const invalid = Boolean(error)

  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-slate-800">
        {label}
        {required && <span className="ml-0.5 text-red-500">*</span>}
      </label>
      {rows === undefined ? (
        <input
          id={id}
          type="text"
          value={value}
          placeholder={placeholder}
          aria-invalid={invalid}
          onChange={(e) => onChange(id, e.target.value)}
          className={controlClass(invalid)}
        />
      ) : (
        <textarea
          id={id}
          rows={rows}
          value={value}
          placeholder={placeholder}
          aria-invalid={invalid}
          onChange={(e) => onChange(id, e.target.value)}
          className={`${controlClass(invalid)} resize-y`}
        />
      )}
      {error && <p className="mt-1 text-xs text-red-500">{error}</p>}
    </div>
  )
}

interface SelectFieldProps {
  id: keyof StructuredFormValues
  label: string
  value: string
  options: string[]
  error?: string
  required?: boolean
  onChange: (id: keyof StructuredFormValues, value: string) => void
}

function SelectField({ id, label, value, options, error, required, onChange }: SelectFieldProps) {
  const invalid = Boolean(error)

  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-slate-800">
        {label}
        {required && <span className="ml-0.5 text-red-500">*</span>}
      </label>
      <select
        id={id}
        value={value}
        aria-invalid={invalid}
        onChange={(e) => onChange(id, e.target.value)}
        className={`${controlClass(invalid)} cursor-pointer`}
      >
        <option value="" disabled>
          请选择
        </option>
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
      {error && <p className="mt-1 text-xs text-red-500">{error}</p>}
    </div>
  )
}

interface FormSectionProps {
  title: string
  required?: boolean
  open: boolean
  onToggle: () => void
  children: ReactNode
}

function FormSection({ title, required, open, onToggle, children }: FormSectionProps) {
  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-center justify-between px-4 py-3 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
      >
        <span>
          {title}
          {required && (
            <span className="ml-1.5 rounded bg-red-50 px-1.5 py-0.5 text-[10px] font-medium text-red-500">
              必填
            </span>
          )}
        </span>
        <ChevronDown
          className={`h-4 w-4 text-slate-400 transition-transform ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>
      {open && <div className="space-y-5 border-t border-slate-200 p-4">{children}</div>}
    </div>
  )
}

export default function AppV2() {
  const [values, setValues] = useState<StructuredFormValues>(INITIAL_VALUES)
  const [errors, setErrors] = useState<
    Partial<Record<keyof StructuredFormValues, string>>
  >({})
  const [openSections, setOpenSections] = useState<Record<BlockId, boolean>>({
    product: true,
    features: false,
    tech: false,
    constraints: false,
  })
  const [showPreview, setShowPreview] = useState(false)
  const [clarificationMessages, setClarificationMessages] = useState<ChatMessage[]>([])
  const [clarificationInput, setClarificationInput] = useState('')
  const [clarificationStreaming, setClarificationStreaming] = useState(false)
  const [clarificationStarted, setClarificationStarted] = useState(false)
  const [clarificationError, setClarificationError] = useState<string | null>(null)
  const [prdPhase, setPrdPhase] = useState<PrdPhase>('idle')
  const [pendingSummary, setPendingSummary] = useState<RequirementsSummary | null>(null)
  const [diffItems, setDiffItems] = useState<SummaryDiffItem[]>([])
  const [syncError, setSyncError] = useState<string | null>(null)
  const [prdContent, setPrdContent] = useState('')
  const [prdError, setPrdError] = useState<string | null>(null)
  const [generationNote, setGenerationNote] = useState<string | null>(null)
  const [prdSummary, setPrdSummary] = useState<RequirementsSummary | null>(null)
  const [prdGenerationStage, setPrdGenerationStage] = useState<PrdGenerationStage>('idle')
  const [prdStageMessage, setPrdStageMessage] = useState<string | null>(null)
  const [apiDocsPhase, setApiDocsPhase] = useState<ApiDocsPhase>('idle')
  const [ragHits, setRagHits] = useState<RagHit[]>([])
  const [ragError, setRagError] = useState<string | null>(null)
  const [apiDocsContent, setApiDocsContent] = useState('')
  const [apiDocsError, setApiDocsError] = useState<string | null>(null)
  const [apiDocsNote, setApiDocsNote] = useState<string | null>(null)

  const previewJson = useMemo(
    () => JSON.stringify(buildRequirementsSummary(values), null, 2),
    [values],
  )

  const toggleSection = (id: BlockId) => {
    setOpenSections((prev) => ({ ...prev, [id]: !prev[id] }))
  }

  const handleChange = (id: keyof StructuredFormValues, value: string) => {
    setValues((prev) => ({ ...prev, [id]: value }))
    setErrors((prev) => {
      const keys: (keyof StructuredFormValues)[] =
        id === 'in_scope' || id === 'out_of_scope' ? ['in_scope', 'out_of_scope'] : [id]
      if (!keys.some((key) => key in prev)) return prev
      const next = { ...prev }
      for (const key of keys) delete next[key]
      return next
    })
  }

  const collectErrors = (): Partial<Record<keyof StructuredFormValues, string>> => {
    const nextErrors: Partial<Record<keyof StructuredFormValues, string>> = {}
    if (!values.product_name.trim()) nextErrors.product_name = '请填写产品名称'
    if (!values.platform) nextErrors.platform = '请选择平台'
    if (!values.product_goal.trim()) nextErrors.product_goal = '请填写核心目标'
    if (!values.target_users.trim()) nextErrors.target_users = '请填写目标用户'

    if (!values.mvp_features.trim()) {
      nextErrors.mvp_features = '请填写 MVP 功能'
    } else {
      const invalidLines = findInvalidLineNumbers(values.mvp_features, isValidFeatureLine)
      if (invalidLines.length > 0) {
        nextErrors.mvp_features = `第 ${invalidLines.join('、')} 行格式不正确：每行需包含「功能名｜描述」`
      }
    }

    const invalidPages = findInvalidLineNumbers(values.ui_pages, isValidPageLine)
    if (invalidPages.length > 0) {
      nextErrors.ui_pages = `第 ${invalidPages.join('、')} 行格式不正确：每行需包含「页面名｜模块列表」`
    }

    const overlaps = findScopeOverlap(values.in_scope, values.out_of_scope)
    if (overlaps.length > 0) {
      nextErrors.out_of_scope = `与「在范围内」存在相同内容：${overlaps.join('、')}`
    }
    return nextErrors
  }

  /** 写入错误状态；返回校验是否通过。未通过时展开出错区域并收起预览。 */
  const applyErrors = (
    nextErrors: Partial<Record<keyof StructuredFormValues, string>>,
  ): boolean => {
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length === 0) return true
    const productErrorKeys: (keyof StructuredFormValues)[] = [
      'product_name',
      'platform',
      'product_goal',
      'target_users',
    ]
    const featureErrorKeys: (keyof StructuredFormValues)[] = ['mvp_features', 'ui_pages']
    const errorKeys = Object.keys(nextErrors) as (keyof StructuredFormValues)[]
    setOpenSections((prev) => ({
      ...prev,
      product: prev.product || errorKeys.some((key) => productErrorKeys.includes(key)),
      features: prev.features || errorKeys.some((key) => featureErrorKeys.includes(key)),
      constraints: prev.constraints || errorKeys.includes('out_of_scope'),
    }))
    setShowPreview(false)
    return false
  }

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (applyErrors(collectErrors())) setShowPreview(true)
  }

  const appendClarificationChunk = (content: string) => {
    setClarificationMessages((prev) => {
      const last = prev[prev.length - 1]
      if (!last || last.role !== 'assistant') return prev
      return [...prev.slice(0, -1), { ...last, content: last.content + content }]
    })
  }

  const finishClarificationStream = () => {
    setClarificationStreaming(false)
    setClarificationMessages((prev) => {
      const last = prev[prev.length - 1]
      if (last && last.role === 'assistant' && !last.content) return prev.slice(0, -1)
      return prev
    })
  }

  const handleStartClarification = async () => {
    if (clarificationStreaming) return
    if (!applyErrors(collectErrors())) return
    setClarificationError(null)
    setClarificationStarted(true)
    setClarificationInput('')
    setClarificationMessages([{ role: 'assistant', content: '' }])
    setClarificationStreaming(true)
    try {
      await startClarificationStream(
        {
          requirements_summary: buildRequirementsSummary(values),
          system_prompt_override: CLARIFICATION_SYSTEM_PROMPT,
        },
        {
          onChunk: appendClarificationChunk,
          onError: (message) => setClarificationError(message),
        },
      )
    } catch (err) {
      setClarificationError(err instanceof Error ? err.message : '澄清对话请求失败')
    } finally {
      finishClarificationStream()
    }
  }

  const handleSendClarification = async () => {
    const content = clarificationInput.trim()
    if (!content || clarificationStreaming || !clarificationStarted) return
    setClarificationInput('')
    setClarificationError(null)
    setClarificationMessages((prev) => [
      ...prev,
      { role: 'user', content },
      { role: 'assistant', content: '' },
    ])
    setClarificationStreaming(true)
    try {
      await continueConversationStream(content, {
        onChunk: appendClarificationChunk,
        onError: (message) => setClarificationError(message),
      })
    } catch (err) {
      setClarificationError(err instanceof Error ? err.message : '澄清对话请求失败')
    } finally {
      finishClarificationStream()
    }
  }

  const startPrdGeneration = async (summary: RequirementsSummary, note: string) => {
    setPrdPhase('generating')
    setPrdContent('')
    setPrdError(null)
    setGenerationNote(note)
    setPrdSummary(summary)
    setPrdGenerationStage('idle')
    setPrdStageMessage(null)
    setApiDocsPhase('idle')
    setRagHits([])
    setRagError(null)
    setApiDocsContent('')
    setApiDocsError(null)
    setApiDocsNote(null)
    try {
      await generatePrdDualAgentStream(
        {
          requirements_summary: summary,
          conversation_history: toConversationHistory(clarificationMessages),
        },
        {
          onChunk: (delta) => setPrdContent((prev) => prev + delta),
          onStage: (event) => {
            setPrdGenerationStage(event.stage)
            setPrdStageMessage(event.message ?? null)
            if (event.stage === 'writing' || event.stage === 'rewriting') setPrdContent('')
          },
          onError: (message) => setPrdError(message),
        },
      )
    } catch (err) {
      setPrdError(err instanceof Error ? err.message : 'PRD 生成失败')
      setPrdGenerationStage('idle')
      setPrdStageMessage(null)
    } finally {
      setPrdPhase('idle')
    }
  }

  /** 生成 PRD：校验 → 回填摘要 → 有变更则进入确认；无变更直接生成。 */
  const handlePreparePrd = async () => {
    if (prdPhase !== 'idle' || apiDocsPhase !== 'idle' || clarificationStreaming) return
    if (!applyErrors(collectErrors())) return
    setSyncError(null)
    setPrdPhase('syncing')
    const current = buildRequirementsSummary(values)
    try {
      const updated = (await syncSummaryFromConversation({
        requirements_summary: current,
        conversation_history: toConversationHistory(clarificationMessages),
      })) as unknown as RequirementsSummary
      const changes = diffSummary(current, updated)
      if (changes.length === 0) {
        await startPrdGeneration(current, '对话未带来摘要变更，直接按当前表单摘要生成。')
        return
      }
      setPendingSummary(updated)
      setDiffItems(changes)
      setPrdPhase('diff')
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : '摘要回填请求失败')
      setPrdPhase('idle')
    }
  }

  const handleConfirmDiff = () => {
    if (prdPhase !== 'diff' || !pendingSummary) return
    const summary = pendingSummary
    setPendingSummary(null)
    setDiffItems([])
    void startPrdGeneration(summary, '已按确认后的摘要生成 PRD。')
  }

  const handleRejectDiff = () => {
    setPendingSummary(null)
    setDiffItems([])
    setPrdPhase('idle')
  }

  const startApiDocsGeneration = async (note: string) => {
    setApiDocsPhase('generating')
    setApiDocsContent('')
    setApiDocsError(null)
    setApiDocsNote(note)
    const summary = prdSummary ?? buildRequirementsSummary(values)
    try {
      await generateApiDocsStream(
        {
          form_answers: formatSummaryAnswers(summary),
          project_summary: JSON.stringify(summary, null, 2),
          prd_content: prdContent,
          conversation_summary: formatConversationSummary(clarificationMessages),
        },
        {
          onChunk: (delta) => setApiDocsContent((prev) => prev + delta),
          onError: (message) => setApiDocsError(message),
        },
      )
    } catch (err) {
      setApiDocsError(err instanceof Error ? err.message : '接口文档生成失败')
    } finally {
      setApiDocsPhase('idle')
    }
  }

  /** 生成接口文档：先检索规范与历史示例，展示确认；无命中直接生成。 */
  const handlePrepareApiDocs = async () => {
    if (apiDocsPhase !== 'idle' || prdPhase !== 'idle' || clarificationStreaming) return
    if (!prdContent.trim()) return
    setRagError(null)
    setApiDocsError(null)
    setApiDocsPhase('retrieving')
    try {
      const hits = await retrieveApiDocsRagHits({
        prd_content: prdContent,
        conversation_history: toConversationHistory(clarificationMessages),
      })
      if (hits.length === 0) {
        await startApiDocsGeneration('未检索到相关规范或历史示例，直接生成接口文档。')
        return
      }
      setRagHits(hits)
      setApiDocsPhase('confirm')
    } catch (err) {
      setRagError(err instanceof Error ? err.message : '规范检索失败')
      setApiDocsPhase('idle')
    }
  }

  const handleConfirmRag = () => {
    if (apiDocsPhase !== 'confirm') return
    setRagHits([])
    void startApiDocsGeneration('已结合确认的规范与历史示例生成接口文档。')
  }

  const handleCancelRag = () => {
    setRagHits([])
    setApiDocsPhase('idle')
  }

  const prdButtonLabel =
    prdPhase === 'syncing'
      ? '正在回填摘要…'
      : prdPhase === 'diff'
        ? '等待确认变更'
        : prdPhase === 'generating'
          ? '正在生成 PRD…'
          : '生成 PRD'

  const apiDocsButtonLabel =
    apiDocsPhase === 'retrieving'
      ? '正在检索相关规范…'
      : apiDocsPhase === 'confirm'
        ? '等待确认参考内容'
        : apiDocsPhase === 'generating'
          ? '正在生成接口文档…'
          : '生成接口文档'

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-3xl px-4 py-4">
          <div className="flex items-baseline gap-3">
            <h1 className="text-lg font-semibold text-slate-900">Harness</h1>
            <p className="text-sm text-slate-400">结构化录入产品信息（V2）</p>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-8">
        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <FormSection
            title="产品与用户"
            required
            open={openSections.product}
            onToggle={() => toggleSection('product')}
          >
            <TextField
              id="product_name"
              label="产品名称"
              value={values.product_name}
              placeholder="例如：星舰看板"
              error={errors.product_name}
              required
              onChange={handleChange}
            />
            <SelectField
              id="platform"
              label="平台"
              value={values.platform}
              options={PLATFORMS}
              error={errors.platform}
              required
              onChange={handleChange}
            />
            <TextField
              id="product_goal"
              label="核心目标"
              value={values.product_goal}
              placeholder="要解决什么问题、为谁带来什么价值，例如：让独立开发者 10 分钟内搭好任务看板"
              error={errors.product_goal}
              required
              rows={3}
              onChange={handleChange}
            />
            <TextField
              id="target_users"
              label="目标用户"
              value={values.target_users}
              placeholder={'每行一个用户角色，例如：\n独立开发者\n小型产品团队'}
              error={errors.target_users}
              required
              rows={3}
              onChange={handleChange}
            />
          </FormSection>

          <FormSection
            title="功能与页面"
            open={openSections.features}
            onToggle={() => toggleSection('features')}
          >
            <TextField
              id="mvp_features"
              label="MVP 功能"
              value={values.mvp_features}
              placeholder={'每行一条：功能名｜描述｜价值\n例如：任务看板｜拖拽调整任务状态｜一眼掌握进度'}
              error={errors.mvp_features}
              required
              rows={5}
              onChange={handleChange}
            />
            <TextField
              id="v2_features"
              label="未来规划"
              value={values.v2_features}
              placeholder={'每行一个未来功能，例如：团队协作'}
              rows={3}
              onChange={handleChange}
            />
            <TextField
              id="ui_pages"
              label="页面结构"
              value={values.ui_pages}
              placeholder={'每行一页：页面名｜模块1,模块2｜备注\n例如：看板页｜任务列表,筛选栏｜默认首页'}
              error={errors.ui_pages}
              rows={4}
              onChange={handleChange}
            />
            <TextField
              id="key_interactions"
              label="关键交互"
              value={values.key_interactions}
              placeholder="描述关键操作与跳转，例如：创建任务 → 拖入对应列 → 状态自动保存"
              rows={3}
              onChange={handleChange}
            />
          </FormSection>

          <FormSection
            title="技术约束"
            open={openSections.tech}
            onToggle={() => toggleSection('tech')}
          >
            <div className="grid gap-5 sm:grid-cols-2">
              <SelectField
                id="auth"
                label="用户认证"
                value={values.auth}
                options={AUTH_OPTIONS}
                onChange={handleChange}
              />
              <SelectField
                id="storage"
                label="数据存储"
                value={values.storage}
                options={STORAGE_OPTIONS}
                onChange={handleChange}
              />
            </div>
            <div className="grid gap-5 sm:grid-cols-2">
              <TextField
                id="frontend_stack"
                label="前端技术"
                value={values.frontend_stack}
                placeholder="例如：React + TypeScript"
                onChange={handleChange}
              />
              <TextField
                id="backend_stack"
                label="后端技术"
                value={values.backend_stack}
                placeholder="例如：FastAPI + PostgreSQL"
                onChange={handleChange}
              />
            </div>
            <TextField
              id="deployment"
              label="部署方式"
              value={values.deployment}
              placeholder="例如：Docker 部署到自有云服务器"
              onChange={handleChange}
            />
            <TextField
              id="llm_usage"
              label="LLM 使用说明"
              value={values.llm_usage}
              placeholder="是否使用 LLM 及用途，例如：用 Claude 生成任务摘要；不使用则填「不使用」"
              rows={3}
              onChange={handleChange}
            />
          </FormSection>

          <FormSection
            title="非功能与范围"
            open={openSections.constraints}
            onToggle={() => toggleSection('constraints')}
          >
            <TextField
              id="security"
              label="安全要求"
              value={values.security}
              placeholder="例如：接口鉴权、敏感字段脱敏"
              rows={2}
              onChange={handleChange}
            />
            <TextField
              id="performance"
              label="性能要求"
              value={values.performance}
              placeholder="例如：首屏加载 < 2s、支持 100 并发"
              rows={2}
              onChange={handleChange}
            />
            <TextField
              id="usability"
              label="可用性要求"
              value={values.usability}
              placeholder="例如：桌面端 Chrome / Edge 最新版，核心操作不超过 3 步"
              rows={2}
              onChange={handleChange}
            />
            <TextField
              id="in_scope"
              label="在范围内"
              value={values.in_scope}
              placeholder="本期必须交付的内容，例如：任务 CRUD、看板视图"
              rows={3}
              onChange={handleChange}
            />
            <TextField
              id="out_of_scope"
              label="不在范围内"
              value={values.out_of_scope}
              placeholder="本期明确不做的内容，例如：团队协作、移动端"
              error={errors.out_of_scope}
              rows={3}
              onChange={handleChange}
            />
          </FormSection>

          <div className="flex gap-2">
            <button
              type="submit"
              className="flex-1 rounded-lg bg-primary-600 py-2.5 text-sm font-medium text-white transition-colors hover:bg-primary-700 active:bg-primary-800"
            >
              提交
            </button>
            <button
              type="button"
              onClick={() => setShowPreview((s) => !s)}
              aria-expanded={showPreview}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
            >
              {showPreview ? '关闭' : '查看 JSON 预览'}
            </button>
          </div>
        </form>

        <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">澄清对话</h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-400">
                AI 基于结构化需求摘要做澄清、补充、确认与纠偏；信息足够时会提示可以生成 PRD。
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleStartClarification()}
              disabled={clarificationStreaming}
              className="shrink-0 rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-primary-700 active:bg-primary-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {clarificationStarted ? '重新开始澄清' : '开始澄清对话'}
            </button>
          </div>

          {clarificationError && (
            <p className="mt-3 text-xs text-red-500">{clarificationError}</p>
          )}

          {clarificationStarted && (
            <>
              <div className="mt-4 max-h-96 space-y-3 overflow-auto">
                {clarificationMessages.map((message, index) => {
                  const isUser = message.role === 'user'
                  const pending =
                    clarificationStreaming &&
                    index === clarificationMessages.length - 1 &&
                    !message.content
                  return (
                    <div key={index} className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}>
                      <div
                        className={`max-w-[85%] whitespace-pre-wrap rounded-xl px-3 py-2 text-sm leading-relaxed ${
                          isUser
                            ? 'bg-primary-600 text-white'
                            : pending
                              ? 'bg-slate-100 italic text-slate-400'
                              : 'bg-slate-100 text-slate-800'
                        }`}
                      >
                        {pending ? '正在输入…' : message.content}
                      </div>
                    </div>
                  )
                })}
              </div>
              <div className="mt-4 flex gap-2">
                <textarea
                  id="clarification_input"
                  rows={2}
                  value={clarificationInput}
                  onChange={(e) => setClarificationInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault()
                      void handleSendClarification()
                    }
                  }}
                  placeholder="回答 AI 的问题或补充信息（Enter 发送，Shift+Enter 换行）"
                  className={`${controlClass(false)} resize-none`}
                />
                <button
                  type="button"
                  onClick={() => void handleSendClarification()}
                  disabled={clarificationStreaming || !clarificationInput.trim()}
                  className="shrink-0 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-700 active:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  发送
                </button>
              </div>
            </>
          )}
        </section>

        <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">生成 PRD</h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-400">
                点击后先基于澄清对话回填需求摘要；如有变更会先展示确认，确认后才开始生成。
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handlePreparePrd()}
              disabled={prdPhase !== 'idle' || apiDocsPhase !== 'idle' || clarificationStreaming}
              className="shrink-0 rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-primary-700 active:bg-primary-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {prdButtonLabel}
            </button>
          </div>
          {syncError && <p className="mt-3 text-xs text-red-500">{syncError}</p>}
        </section>

        {prdPhase === 'diff' && (
          <SummaryDiffPanel
            items={diffItems}
            onConfirm={handleConfirmDiff}
            onReject={handleRejectDiff}
          />
        )}

        {showPreview && (
          <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-base font-semibold text-slate-900">JSON 预览</h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-400">
              实时反映表单内容，与 field-schema.json 对齐；schema 未定义的录入项放入
              key_interactions 与 non_functional / scope 扩展字段。
            </p>
            <pre className="mt-3 max-h-80 overflow-auto rounded-lg bg-slate-900 p-4 font-mono text-xs leading-relaxed text-slate-100">
              {previewJson}
            </pre>
          </section>
        )}

        {(prdPhase === 'generating' || prdContent || prdError) && (
          <div className="mt-6">
            {generationNote && <p className="mb-2 text-xs text-slate-400">{generationNote}</p>}
            {prdError && (
              <p className="mb-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-600">
                {prdError}
              </p>
            )}
            <DocumentReview
              title="PRD 草稿"
              content={prdContent}
              streamingContent={prdPhase === 'generating' ? prdContent : ''}
              status={prdPhase === 'generating' ? 'generating' : 'ready'}
              generatingLabel={
                prdPhase === 'generating' && prdGenerationStage !== 'idle'
                  ? (prdStageMessage ??
                    (prdGenerationStage === 'done'
                      ? '生成完成'
                      : PRD_STAGE_TEXT[prdGenerationStage]))
                  : undefined
              }
              actions={
                prdPhase === 'idle' && prdContent.trim()
                  ? [
                      {
                        label: apiDocsButtonLabel,
                        variant: 'primary',
                        disabled: apiDocsPhase !== 'idle' || clarificationStreaming,
                        onClick: () => void handlePrepareApiDocs(),
                      },
                    ]
                  : undefined
              }
            />
          </div>
        )}

        {ragError && (
          <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-600">
            {ragError}
          </p>
        )}

        {apiDocsPhase === 'confirm' && (
          <RagHitsPanel
            hits={ragHits}
            onConfirm={handleConfirmRag}
            onCancel={handleCancelRag}
          />
        )}

        {(apiDocsPhase === 'generating' || apiDocsContent || apiDocsError) && (
          <div className="mt-6">
            {apiDocsNote && <p className="mb-2 text-xs text-slate-400">{apiDocsNote}</p>}
            {apiDocsError && (
              <p className="mb-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-600">
                {apiDocsError}
              </p>
            )}
            <DocumentReview
              title="接口文档草稿"
              content={apiDocsContent}
              streamingContent={apiDocsPhase === 'generating' ? apiDocsContent : ''}
              status={apiDocsPhase === 'generating' ? 'generating' : 'ready'}
            />
          </div>
        )}
      </main>
    </div>
  )
}
