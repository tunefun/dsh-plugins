import { outlineFor } from './cache'
import { observeHeadings } from './headingObserver'
import { observeReplies } from './replyObserver'
import type { Cleanup, Nodes, OutlineData, SessionId, State } from './types'

export type TrackerOptions = {
  id: SessionId
  root: HTMLElement
  nodes: Nodes
  initialSignal: string
  /** False while this occurrence is hidden or another Session owns the main chat side. */
  isActive: () => boolean
  isOpen: () => boolean
  publish: (value: State) => void
  /** Native sidebar tabs notify here; embedded drawers call onOpenChange directly. */
  subscribeOpen?: (notify: Cleanup) => Cleanup
}
export type Tracker = {
  onSignal: (signal: string) => void
  onOpenChange: () => void
  dispose: Cleanup
}

/** One occurrence's reading state, cache consumer and highlight lifecycle. */
export function createTracker(options: TrackerOptions): Tracker {
  const { id, root, nodes, initialSignal, isActive, isOpen, publish } = options
  let outlineData: OutlineData | undefined
  let latest: State = null
  let selectedRow: HTMLElement | undefined
  let selectedNode: ReturnType<Nodes['get']>
  let active = 0
  let openState = isOpen()
  let previousSignal = initialSignal
  let autoFrame = 0
  let headingCleanup: Cleanup | undefined
  let disposed = false

  function emit(value: State) {
    latest = value
    publish(value)
  }
  function stopHighlights() {
    headingCleanup?.()
    headingCleanup = undefined
  }
  function syncHighlights() {
    stopHighlights()
    if (!openState || !outlineData?.eligible) return
    const items = outlineData.items
    headingCleanup = observeHeadings(root, items, (index) => {
      active = index
      if (latest && 'items' in latest && latest.root === root) emit({ ...latest, active })
    })
  }
  function onOpenChange() {
    if (disposed) return
    const next = isOpen()
    if (next === openState) return
    openState = next
    if (openState) syncHighlights()
    else stopHighlights()
  }
  function selectRow(row: HTMLElement | undefined) {
    if (disposed || !isActive()) return
    const node = row ? nodes.get(row.dataset.chatNodeKey ?? '') : undefined
    // Turn lifecycle notifications often leave the visible reply unchanged.
    if (row === selectedRow && node === selectedNode) return
    selectedRow = row
    selectedNode = node
    stopHighlights()
    active = 0
    outlineData = undefined
    if (!row || node?.kind !== 'assistant-step') {
      emit(null)
      return
    }
    // Never parse or show a reply while its final node is still absent.
    if (node.data.status === 'running' || node.data.finalNode === undefined) {
      emit({ id, root, row, empty: 'generating' })
      return
    }
    const data = outlineFor(row, node)
    if (!data.eligible) {
      emit({ id, root, row, empty: 'empty' })
      return
    }
    outlineData = data
    emit({ id, root, row, items: data.items, active: 0 })
    syncHighlights()
  }

  const replies = observeReplies(root, selectRow)
  const unwatch = options.subscribeOpen?.(() => {
    if (!disposed && isActive()) onOpenChange()
  })

  function onSignal(next: string) {
    if (disposed || next === previousSignal) return
    previousSignal = next
    if (autoFrame) cancelAnimationFrame(autoFrame)
    autoFrame = requestAnimationFrame(() => {
      autoFrame = 0
      if (disposed || !isActive()) return
      const row = replies.current()
      // A Turn lifecycle change may have settled the visible reply. Refresh
      // its cache, but never open a tab or drawer automatically.
      if (row) selectRow(row)
    })
  }

  return {
    onSignal,
    onOpenChange,
    dispose() {
      disposed = true
      if (autoFrame) cancelAnimationFrame(autoFrame)
      autoFrame = 0
      stopHighlights()
      unwatch?.()
      replies.dispose()
      outlineData = undefined
      latest = null
      selectedRow = undefined
      selectedNode = undefined
    },
  }
}
