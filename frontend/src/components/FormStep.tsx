import { useState, type FormEvent } from 'react'
import { ChevronDown } from 'lucide-react'

import type { QuestionConfig, QuestionsConfig } from '../types'

export type FormValues = Record<string, string>

interface FormStepProps {
  questions: QuestionsConfig
  values: FormValues
  onChange: (id: string, value: string) => void
  onSubmit: () => void
}

const controlBase =
  'w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 transition-colors placeholder:text-slate-400 focus:outline-none focus:ring-2'

function controlClass(hasError: boolean) {
  return `${controlBase} ${
    hasError
      ? 'border-red-400 focus:border-red-500 focus:ring-red-400/30'
      : 'border-slate-300 focus:border-primary-500 focus:ring-primary-500/30'
  }`
}

interface QuestionFieldProps {
  question: QuestionConfig
  value: string
  error?: string
  onChange: (value: string) => void
}

function QuestionField({ question, value, error, onChange }: QuestionFieldProps) {
  const { id, label, description, type, required, options = [] } = question
  const invalid = Boolean(error)

  const title = (
    <>
      {label}
      {required && <span className="ml-0.5 text-red-500">*</span>}
    </>
  )

  if (type === 'radio') {
    return (
      <fieldset>
        <legend className="mb-1.5 text-sm font-medium text-slate-800">{title}</legend>
        {description && (
          <p className="mb-2 text-xs leading-relaxed text-slate-400">{description}</p>
        )}
        <div className="flex flex-wrap gap-2">
          {options.map((option) => {
            const selected = value === option
            return (
              <label
                key={option}
                className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors ${
                  selected
                    ? 'border-primary-500 bg-primary-50 text-primary-700'
                    : 'border-slate-300 bg-white text-slate-700 hover:border-slate-400'
                }`}
              >
                <input
                  type="radio"
                  name={id}
                  value={option}
                  checked={selected}
                  onChange={() => onChange(option)}
                  className="accent-primary-600"
                />
                {option}
              </label>
            )
          })}
        </div>
        {error && <p className="mt-1 text-xs text-red-500">{error}</p>}
      </fieldset>
    )
  }

  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-slate-800">
        {title}
      </label>
      {description && (
        <p className="mb-2 text-xs leading-relaxed text-slate-400">{description}</p>
      )}
      {type === 'text' && (
        <input
          id={id}
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="请输入"
          aria-invalid={invalid}
          className={controlClass(invalid)}
        />
      )}
      {type === 'textarea' && (
        <textarea
          id={id}
          rows={3}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="请输入"
          aria-invalid={invalid}
          className={`${controlClass(invalid)} resize-y`}
        />
      )}
      {type === 'select' && (
        <select
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={invalid}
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
      )}
      {error && <p className="mt-1 text-xs text-red-500">{error}</p>}
    </div>
  )
}

export default function FormStep({ questions, values, onChange, onSubmit }: FormStepProps) {
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})

  const handleChange = (id: string, value: string) => {
    onChange(id, value)
    setErrors((prev) => {
      if (!(id in prev)) return prev
      const next = { ...prev }
      delete next[id]
      return next
    })
  }

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const nextErrors: Record<string, string> = {}
    for (const q of [...questions.base_questions, ...questions.advanced_questions]) {
      if (q.required && !(values[q.id] ?? '').trim()) {
        nextErrors[q.id] = '此项为必填'
      }
    }
    setErrors(nextErrors)
    if (questions.advanced_questions.some((q) => nextErrors[q.id])) {
      setShowAdvanced(true)
    }
    if (Object.keys(nextErrors).length > 0) return
    onSubmit()
  }

  const renderField = (q: QuestionConfig) => (
    <QuestionField
      key={q.id}
      question={q}
      value={values[q.id] ?? ''}
      error={errors[q.id]}
      onChange={(value) => handleChange(q.id, value)}
    />
  )

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-6">
      <div className="space-y-5">{questions.base_questions.map(renderField)}</div>

      {questions.advanced_questions.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-slate-200">
          <button
            type="button"
            onClick={() => setShowAdvanced((s) => !s)}
            aria-expanded={showAdvanced}
            className="flex w-full items-center justify-between px-4 py-3 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
          >
            <span>
              高级问题
              <span className="ml-1 font-normal text-slate-400">
                （选填，{questions.advanced_questions.length} 项）
              </span>
            </span>
            <ChevronDown
              className={`h-4 w-4 text-slate-400 transition-transform ${
                showAdvanced ? 'rotate-180' : ''
              }`}
            />
          </button>
          {showAdvanced && (
            <div className="space-y-5 border-t border-slate-200 p-4">
              {questions.advanced_questions.map(renderField)}
            </div>
          )}
        </div>
      )}

      <button
        type="submit"
        className="w-full rounded-lg bg-primary-600 py-2.5 text-sm font-medium text-white transition-colors hover:bg-primary-700 active:bg-primary-800"
      >
        提交
      </button>
    </form>
  )
}
