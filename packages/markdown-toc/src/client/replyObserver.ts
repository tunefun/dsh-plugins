import { readingBounds } from './geometry'
import { assistant } from './outline'
import type { Cleanup } from './types'

function collectRows(node: Node, rows: Set<HTMLElement>) {
  if (node.nodeType !== 1) return
  const element = node as HTMLElement
  if (element.matches(assistant)) rows.add(element)
  else for (const row of element.querySelectorAll<HTMLElement>(assistant)) rows.add(row)
}

/**
 * Track mounted replies and the reply under the reading line using browser
 * intersection data. Ordinary scrolling never queries the whole conversation.
 */
export function observeReplies(
  root: HTMLElement,
  onCurrent: (row: HTMLElement | undefined) => void,
): { current: () => HTMLElement | undefined; dispose: Cleanup } {
  const mounted = new Set<HTMLElement>()
  const visible = new Set<HTMLElement>()
  let current: HTMLElement | undefined

  function choose(): HTMLElement | undefined {
    const { top, bottom, tail } = readingBounds(root)
    const focus = top + (bottom - top) * 0.32
    let best: HTMLElement | undefined
    let distance = Infinity
    let bestTop = -Infinity
    for (const row of visible) {
      const rect = row.getBoundingClientRect()
      if (!rect.height || rect.top >= bottom || rect.bottom <= top) continue
      if (tail) {
        if (rect.top > bestTop) {
          best = row
          bestTop = rect.top
        }
        continue
      }
      const gap = Math.max(0, rect.top - focus, focus - rect.bottom)
      if (gap < distance || (gap === distance && rect.top > bestTop)) {
        best = row
        distance = gap
        bestTop = rect.top
      }
    }
    return best
  }

  function publishCurrent() {
    const next = choose()
    if (next === current) return
    current = next
    onCurrent(next)
  }

  const intersection = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const row = entry.target as HTMLElement
        if (!mounted.has(row)) continue
        if (entry.isIntersecting) visible.add(row)
        else visible.delete(row)
      }
      publishCurrent()
    },
    { root, threshold: 0 },
  )

  function add(row: HTMLElement) {
    if (!row.isConnected || !root.contains(row) || mounted.has(row)) return
    mounted.add(row)
    intersection.observe(row)
  }

  const mutations = new MutationObserver((records) => {
    let changed = false
    for (const record of records) {
      // Markdown streaming rewrites content inside existing reply rows. Those
      // mutations cannot add or remove a row, so do not walk their node lists.
      const target = record.target as HTMLElement
      const owner = target.nodeType === 1 ? target.closest<HTMLElement>(assistant) : null
      if (owner && mounted.has(owner)) continue
      const added = new Set<HTMLElement>()
      for (const node of record.addedNodes) collectRows(node, added)
      for (const row of added) {
        if (mounted.has(row)) continue
        add(row)
        changed = true
      }
      if (record.removedNodes.length) {
        for (const row of [...mounted]) {
          if (row.isConnected && root.contains(row)) continue
          mounted.delete(row)
          visible.delete(row)
          intersection.unobserve(row)
          changed = true
        }
      }
    }
    if (changed) publishCurrent()
  })
  mutations.observe(root, { childList: true, subtree: true })

  // One initial query discovers rows already mounted before this observer attached.
  for (const row of root.querySelectorAll<HTMLElement>(assistant)) add(row)

  return {
    current: () => current,
    dispose() {
      mutations.disconnect()
      intersection.disconnect()
      mounted.clear()
      visible.clear()
      current = undefined
    },
  }
}
