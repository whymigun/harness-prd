import type { RagHit } from '../services/api'

interface RagHitsPanelProps {
  hits: RagHit[]
  onConfirm: () => void
  onCancel: () => void
}

function sourceBadgeClass(source: string): string {
  return source.startsWith('示例')
    ? 'bg-amber-100 text-amber-700'
    : 'bg-primary-50 text-primary-700'
}

export default function RagHitsPanel({ hits, onConfirm, onCancel }: RagHitsPanelProps) {
  return (
    <section
      aria-label="接口文档参考确认"
      className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm"
    >
      <div>
        <h2 className="text-base font-semibold text-slate-900">接口文档参考</h2>
        <p className="mt-1 text-xs leading-relaxed text-slate-400">
          检索到 {hits.length}{' '}
          条与本 PRD 相关的团队接口规范和历史接口示例。确认后将生成接口文档；取消则本次不生成。
        </p>
      </div>

      <ul className="mt-4 divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200">
        {hits.map((hit) => (
          <li key={hit.id} className="px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${sourceBadgeClass(hit.source)}`}
              >
                {hit.source}
              </span>
              <span className="text-sm font-medium text-slate-800">{hit.title}</span>
            </div>
            <p className="mt-1.5 whitespace-pre-wrap break-words text-xs leading-relaxed text-slate-600">
              {hit.content}
            </p>
            {hit.reason && (
              <p className="mt-1.5 text-[11px] italic leading-relaxed text-slate-400">
                相关性：{hit.reason}
              </p>
            )}
          </li>
        ))}
      </ul>

      <div className="mt-4 flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
        >
          取消
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-primary-700 active:bg-primary-800"
        >
          确认并生成接口文档
        </button>
      </div>
    </section>
  )
}
