import type { SummaryDiffItem, SummaryDiffType } from '../utils/summaryDiff'

interface TypeMeta {
  label: string
  badge: string
  afterBox: string
}

const TYPE_META: Record<SummaryDiffType, TypeMeta> = {
  added: {
    label: '新增',
    badge: 'bg-green-100 text-green-700',
    afterBox: 'bg-green-50 text-green-800',
  },
  modified: {
    label: '修改',
    badge: 'bg-blue-100 text-blue-700',
    afterBox: 'bg-blue-50 text-blue-800',
  },
  deleted: {
    label: '删除',
    badge: 'bg-red-100 text-red-700',
    afterBox: 'bg-red-50 text-red-800',
  },
}

interface SummaryDiffPanelProps {
  items: SummaryDiffItem[]
  onConfirm: () => void
  onReject: () => void
  busy?: boolean
}

export default function SummaryDiffPanel({
  items,
  onConfirm,
  onReject,
  busy = false,
}: SummaryDiffPanelProps) {
  return (
    <section
      aria-label="需求摘要变更确认"
      className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm"
    >
      <div>
        <h2 className="text-base font-semibold text-slate-900">需求摘要变更确认</h2>
        <p className="mt-1 text-xs leading-relaxed text-slate-400">
          澄清对话带来 {items.length}{' '}
          处摘要变更。确认后将以更新后的摘要生成 PRD；拒绝更改则取消本次生成，不改动任何内容。
        </p>
      </div>

      <ul className="mt-4 divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200">
        {items.map((item, index) => {
          const meta = TYPE_META[item.type]
          return (
            <li key={index} className="px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-700">
                  {item.path}
                </code>
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${meta.badge}`}
                >
                  {meta.label}
                </span>
              </div>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <div className="rounded-lg bg-slate-50 px-3 py-2">
                  <p className="text-[11px] font-medium text-slate-400">变更前</p>
                  <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-relaxed text-slate-600">
                    {item.before || (item.type === 'added' ? '（无）' : '（空）')}
                  </p>
                </div>
                <div className={`rounded-lg px-3 py-2 ${meta.afterBox}`}>
                  <p className="text-[11px] font-medium opacity-60">变更后</p>
                  <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-relaxed">
                    {item.type === 'deleted' ? '（已删除）' : item.after || '（空）'}
                  </p>
                </div>
              </div>
            </li>
          )
        })}
      </ul>

      <div className="mt-4 flex justify-end gap-2">
        <button
          type="button"
          onClick={onReject}
          disabled={busy}
          className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
        >
          拒绝更改
        </button>
        <button
          type="button"
          onClick={onConfirm}
          disabled={busy}
          className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-primary-700 active:bg-primary-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          确认更新
        </button>
      </div>
    </section>
  )
}
