import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'

import FormStep, { type FormValues } from './components/FormStep'
import { getQuestions } from './services/api'
import type { QuestionsConfig } from './types'

const STORAGE_KEY = 'harness_form_data'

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

function App() {
  const [questions, setQuestions] = useState<QuestionsConfig | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [formData, setFormData] = useState<FormValues>(loadStoredValues)
  const [submitted, setSubmitted] = useState(false)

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
    setSubmitted(false)
  }

  const handleSubmit = () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(formData))
    setSubmitted(true)
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-3xl items-baseline gap-3 px-4 py-4">
          <h1 className="text-lg font-semibold text-slate-900">Harness</h1>
          <p className="text-sm text-slate-400">填写产品信息，生成 PRD</p>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-8">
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
            {submitted && (
              <div className="mb-4 rounded-lg bg-emerald-50 px-4 py-2.5 text-sm text-emerald-600">
                已提交，表单数据已保存到本地
              </div>
            )}
            <FormStep
              questions={questions}
              values={formData}
              onChange={handleChange}
              onSubmit={handleSubmit}
            />
          </section>
        )}
      </main>
    </div>
  )
}

export default App
