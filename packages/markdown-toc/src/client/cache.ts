import { measureOutline } from './outline'
import type { OutlineData, Reply } from './types'

type CacheEntry = { seq: number; data: OutlineData }

// Keyed by the rendered reply, not the Session. Unmounted replies become collectable.
const cache = new WeakMap<HTMLElement, CacheEntry>()
const EMPTY: OutlineData = { eligible: false, items: [] }

/** Generate only after a reply has a durable final node; reuse it on every later visit. */
export function outlineFor(row: HTMLElement, node: Reply | undefined): OutlineData {
  const seq = node?.data.finalNode?.seq
  if (!node || node.kind !== 'assistant-step' || seq === undefined || node.data.status === 'running') {
    return EMPTY
  }
  const hit = cache.get(row)
  if (hit?.seq === seq) return hit.data
  const data = measureOutline(row, node)
  cache.set(row, { seq, data })
  return data
}
