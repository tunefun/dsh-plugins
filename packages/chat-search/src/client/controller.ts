/** Shared open state for the in-conversation find bar, keyed per conversation occurrence. */

export interface SearchOpenState {
  /** Stable id of the conversation content element whose bar is open. */
  readonly occurrence: number | null
  readonly request: number
  /** Text selected in the conversation when the shortcut fired, or null to keep the query. */
  readonly seed: string | null
  /** The selection the seed came from, so the bar can start on that match. */
  readonly selection: Range | null
}

export interface SearchController {
  readonly subscribe: (listener: () => void) => () => void
  readonly getState: () => SearchOpenState
  /** Stable id for one mounted conversation content element. */
  readonly occurrenceOf: (content: Element) => number
  readonly isOpen: (occurrence: number) => boolean
  /** Open the bar for one occurrence, optionally seeding its query from selected text. */
  readonly open: (occurrence: number, seed?: string | null, selection?: Range | null) => void
  readonly close: (occurrence?: number) => void
  readonly toggle: (occurrence: number, seed?: string | null, selection?: Range | null) => void
}

/**
 * Create the browser-local store shared by the conversation hosts and the
 * keyboard command.
 * @returns observable open state with one active conversation occurrence at a time.
 */
export function createSearchController(): SearchController {
  let state: SearchOpenState = { occurrence: null, request: 0, seed: null, selection: null }
  let nextId = 1
  const ids = new WeakMap<Element, number>()
  const listeners = new Set<() => void>()
  const emit = (): void => {
    for (const listener of [...listeners]) listener()
  }
  const set = (next: SearchOpenState): void => {
    if (next.occurrence === state.occurrence && next.request === state.request) return
    state = next
    emit()
  }
  const close = (occurrence?: number): void => {
    if (occurrence !== undefined && state.occurrence !== occurrence) return
    if (state.occurrence === null) return
    set({ occurrence: null, request: state.request, seed: null, selection: null })
  }
  return {
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getState: () => state,
    occurrenceOf: (content) => {
      const existing = ids.get(content)
      if (existing !== undefined) return existing
      const id = nextId
      nextId += 1
      ids.set(content, id)
      return id
    },
    isOpen: occurrence => state.occurrence === occurrence,
    open: (occurrence, seed = null, selection = null) => {
      set({ occurrence, request: state.request + 1, seed, selection })
    },
    close,
    toggle: (occurrence, seed = null, selection = null) => {
      if (state.occurrence === occurrence) close()
      else set({ occurrence, request: state.request + 1, seed, selection })
    },
  }
}
