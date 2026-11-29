import { useEffect, useState } from 'react'
import { Check, Loader2 } from 'lucide-react'

import FormStep, { type FormValues } from './components/FormStep'
import { getQuestions } from './services/api'
import { STEPS, type QuestionsConfig, type ViewState } from './types'

const STORAGE_KEY = 'harness_form_data'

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
  const [viewState, setViewState] = useState<ViewState>('form')
  const [questions, setQuestions] = useState<QuestionsConfig | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [formData, setFormData] = useState<FormValues>(loadStoredValues)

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

  const handleChange = (id: string, value: string) => {
    setFormData((prev) => ({ ...prev, [id]: value }))
  }

  const handleSubmit = () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(formData))
    setViewState('chatting')
  }

  const currentStepLabel =
    STEPS[Math.min(VIEW_STEP_INDEX[viewState], STEPS.length - 1)].label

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
                  onSubmit={handleSubmit}
                />
              </section>
            )}
          </>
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
