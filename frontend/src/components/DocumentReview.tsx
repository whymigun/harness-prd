import { useEffect, useState, type KeyboardEvent } from 'react'
import { Check, Copy, Loader2, Sparkles } from 'lucide-react'

import MarkdownContent from './MarkdownContent'

export type DocumentReviewStatus = 'generating' | 'ready'

export interface DocumentAction {
  label: string
  onClick: () => void
  variant?: 'primary' | 'secondary'
  disabled?: boolean
}

interface DocumentReviewProps {
  title: string
  content: string
  streamingContent?: string
  status: DocumentReviewStatus
  generatingLabel?: string
  onChange?: (content: string) => void
  onOptimize?: (instruction: string) => void
  actions?: DocumentAction[]
  className?: string
}

type CopyState = 'idle' | 'copied' | 'failed'

async function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // 权限被拒或非安全上下文时退回 execCommand
    }
  }
  const el = document.createElement('textarea')
  el.value = text
  el.setAttribute('readonly', '')
  el.style.position = 'fixed'
  el.style.opacity = '0'
  document.body.appendChild(el)
  el.select()
  let ok = false
  try {
    ok = document.execCommand('copy')
  } catch {
    ok = false
  }
  document.body.removeChild(el)
  return ok
}

const ACTION_STYLES: Record<NonNullable<DocumentAction['variant']>, string> = {
  primary:
    'bg-primary-600 text-white hover:bg-primary-700 disabled:bg-slate-300 disabled:text-white',
  secondary:
    'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:text-slate-400',
}

export default function DocumentReview({
  title,
  content,
  streamingContent = '',
  status,
  generatingLabel,
  onChange,
  onOptimize,
  actions = [],
  className = '',
}: DocumentReviewProps) {
  const [instruction, setInstruction] = useState('')
  const [copyState, setCopyState] = useState<CopyState>('idle')

  const generating = status === 'generating'
  const canEdit = status === 'ready' && Boolean(onChange)
  const canOptimize = status === 'ready' && Boolean(onOptimize)
  const canCopy = status === 'ready' && content.length > 0

  useEffect(() => {
    if (copyState === 'idle') return
    const timer = window.setTimeout(() => setCopyState('idle'), 2000)
    return () => window.clearTimeout(timer)
  }, [copyState])

  const handleCopy = async () => {
    if (!canCopy) return
    setCopyState((await copyText(content)) ? 'copied' : 'failed')
  }

  const submitOptimize = () => {
    const text = instruction.trim()
    if (!text || !canOptimize) return
    onOptimize?.(text)
    setInstruction('')
  }

  const handleInstructionKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      submitOptimize()
    }
  }

  return (
    <section
      aria-busy={generating}
      className={`overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm ${className}`}
    >
      <header className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="truncate text-base font-semibold text-slate-900">{title}</h2>
          <span
            className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${
              generating
                ? 'border-primary-200 bg-primary-50 text-primary-700'
                : 'border-slate-200 bg-slate-50 text-slate-500'
            }`}
          >
            {generating && <Loader2 className="h-3 w-3 animate-spin" />}
            {generating ? (generatingLabel ?? '生成中') : '可编辑'}
          </span>
        </div>
        <button
          type="button"
          onClick={handleCopy}
          disabled={!canCopy}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-600 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {copyState === 'copied' ? (
            <Check className="h-3.5 w-3.5 text-emerald-600" />
          ) : (
            <Copy className="h-3.5 w-3.5" />
          )}
          {copyState === 'copied' ? '已复制' : copyState === 'failed' ? '复制失败' : '复制'}
        </button>
      </header>

      <div className="p-4">
        {generating ? (
          <div
            aria-live="polite"
            className="h-[60vh] min-h-[320px] overflow-y-auto rounded-xl border border-slate-200 bg-slate-50 p-4"
          >
            {streamingContent ? (
              <>
                <MarkdownContent content={streamingContent} />
                <span
                  aria-hidden="true"
                  className="ml-0.5 inline-block h-4 w-1.5 animate-pulse rounded-sm bg-primary-500 align-text-bottom"
                />
              </>
            ) : (
              <div className="flex h-full items-center justify-center gap-2 text-sm text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin" />
                正在生成…
              </div>
            )}
          </div>
        ) : (
          <textarea
            value={content}
            onChange={(e) => onChange?.(e.target.value)}
            readOnly={!canEdit}
            spellCheck={false}
            placeholder="文档内容为空"
            className={`block h-[60vh] min-h-[320px] w-full resize-y rounded-xl border p-4 font-mono text-[13px] leading-relaxed shadow-sm transition-colors focus:outline-none ${
              canEdit
                ? 'border-slate-300 bg-white text-slate-900 focus:border-primary-500 focus:ring-2 focus:ring-primary-500/30'
                : 'border-slate-200 bg-slate-50 text-slate-500'
            }`}
          />
        )}
      </div>

      {canOptimize && (
        <div className="flex items-center gap-2 border-t border-slate-200 px-4 py-3">
          <input
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            onKeyDown={handleInstructionKeyDown}
            placeholder="告诉 AI 如何修改，例如：把目标用户改为中小电商卖家"
            className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500/30"
          />
          <button
            type="button"
            onClick={submitOptimize}
            disabled={!instruction.trim()}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-primary-200 bg-primary-50 px-3 py-2 text-sm font-medium text-primary-700 transition-colors hover:bg-primary-100 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-50 disabled:text-slate-400"
          >
            <Sparkles className="h-4 w-4" />
            AI 优化
          </button>
        </div>
      )}

      {actions.length > 0 && (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-slate-50/60 px-4 py-3">
          {actions.map((action, index) => (
            <button
              key={index}
              type="button"
              onClick={action.onClick}
              disabled={action.disabled}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed ${
                ACTION_STYLES[action.variant ?? 'secondary']
              }`}
            >
              {action.label}
            </button>
          ))}
        </div>
      )}
    </section>
  )
}
