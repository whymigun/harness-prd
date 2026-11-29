import type { RequirementsSummary } from '../AppV2'

export type SummaryDiffType = 'added' | 'modified' | 'deleted'

export interface SummaryDiffItem {
  /** 字段路径，例如 product_name、mvp_features[评论功能].description */
  path: string
  type: SummaryDiffType
  before: string
  after: string
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function toText(value: unknown): string {
  if (value === undefined || value === null) return ''
  if (typeof value === 'string') return value
  return JSON.stringify(value)
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => deepEqual(item, b[index]))
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = Object.keys(a)
    return (
      keys.length === Object.keys(b).length &&
      keys.every((key) => key in b && deepEqual(a[key], b[key]))
    )
  }
  return false
}

function isScalar(value: unknown): boolean {
  return value === null || typeof value !== 'object'
}

/** 数组元素全部是带唯一 name 的对象时返回 name → 元素 的映射，否则返回 null。 */
function collectNamedItems(items: unknown[]): Map<string, Record<string, unknown>> | null {
  const named = new Map<string, Record<string, unknown>>()
  for (const item of items) {
    if (!isPlainObject(item) || typeof item.name !== 'string' || !item.name) return null
    if (named.has(item.name)) return null
    named.set(item.name, item)
  }
  return named
}

type Push = (item: SummaryDiffItem) => void

function walkArray(path: string, before: unknown[], after: unknown[], push: Push): void {
  const beforeNamed = collectNamedItems(before)
  const afterNamed = collectNamedItems(after)

  if (beforeNamed && afterNamed) {
    for (const [name, item] of beforeNamed) {
      const itemPath = `${path}[${name}]`
      const updated = afterNamed.get(name)
      if (!updated) {
        push({ path: itemPath, type: 'deleted', before: toText(item), after: '' })
      } else {
        walk(itemPath, item, updated, push)
      }
    }
    for (const [name, item] of afterNamed) {
      if (!beforeNamed.has(name)) {
        push({ path: `${path}[${name}]`, type: 'added', before: '', after: toText(item) })
      }
    }
    return
  }

  if (before.every(isScalar) && after.every(isScalar)) {
    const beforeSet = new Set(before.map(toText))
    const afterSet = new Set(after.map(toText))
    for (const value of beforeSet) {
      if (!afterSet.has(value)) {
        push({ path: `${path}[${value}]`, type: 'deleted', before: value, after: '' })
      }
    }
    for (const value of afterSet) {
      if (!beforeSet.has(value)) {
        push({ path: `${path}[${value}]`, type: 'added', before: '', after: value })
      }
    }
    return
  }

  if (!deepEqual(before, after)) {
    push({ path, type: 'modified', before: toText(before), after: toText(after) })
  }
}

function walk(path: string, before: unknown, after: unknown, push: Push): void {
  if (isPlainObject(before) && isPlainObject(after)) {
    for (const key of Object.keys(before)) {
      const childPath = path ? `${path}.${key}` : key
      if (!(key in after)) {
        push({ path: childPath, type: 'deleted', before: toText(before[key]), after: '' })
      } else {
        walk(childPath, before[key], after[key], push)
      }
    }
    for (const key of Object.keys(after)) {
      if (!(key in before)) {
        push({
          path: path ? `${path}.${key}` : key,
          type: 'added',
          before: '',
          after: toText(after[key]),
        })
      }
    }
    return
  }
  if (Array.isArray(before) && Array.isArray(after)) {
    walkArray(path, before, after, push)
    return
  }
  if (!deepEqual(before, after)) {
    push({ path, type: 'modified', before: toText(before), after: toText(after) })
  }
}

/** 对比前后两份结构化摘要，输出字段级变更（新增 / 修改 / 删除）。 */
export function diffSummary(
  before: RequirementsSummary,
  after: RequirementsSummary,
): SummaryDiffItem[] {
  const items: SummaryDiffItem[] = []
  walk('', before, after, (item) => items.push(item))
  return items
}
