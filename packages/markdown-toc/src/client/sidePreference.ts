import type { SessionId } from './types'

const PREFIX = '@tunefun/dsh-markdown-toc:side:'
const PINNED = '@tunefun/dsh-markdown-toc:pinned'
const MAIN_MODE = '@tunefun/dsh-markdown-toc:mode:main'
const SIDE_MODE = '@tunefun/dsh-markdown-toc:mode:side'
const MAIN_FLOATING = '@tunefun/dsh-markdown-toc:main-floating:'
const SIDE_PANE = '@tunefun/dsh-markdown-toc:side-pane:'
const PANE_TOKEN = '@tunefun/dsh-markdown-toc:pane-token:'
export type MainMode = 'sidebar' | 'floating'
export type SideMode = 'floating' | 'split'
export type StoredPaneBinding = { token: string; tabId: string; host: string }
let pinned: boolean | undefined
let mainMode: MainMode | undefined
let sideMode: SideMode | undefined
const pinnedListeners = new Set<() => void>()
const mainFloatingListeners = new Set<() => void>()
const mainFloatingMemory = new Set<SessionId>()

function storage(root: HTMLElement): Storage | undefined {
  try {
    return root.ownerDocument.defaultView?.sessionStorage
  } catch {
    return undefined
  }
}

/** An embedded chat has no native outline tab; remember its own drawer in this window. */
export function readSideOpen(root: HTMLElement, id: SessionId): boolean {
  try {
    return storage(root)?.getItem(PREFIX + id) === '1'
  } catch {
    return false
  }
}

export function writeSideOpen(root: HTMLElement, id: SessionId, open: boolean) {
  try {
    storage(root)?.setItem(PREFIX + id, open ? '1' : '0')
  } catch {
    // Private or disabled storage must not prevent in-memory operation.
  }
}

function preferenceStorage(root: HTMLElement): Storage | undefined {
  try {
    return root.ownerDocument.defaultView?.localStorage
  } catch {
    return undefined
  }
}

export function readPinned(root: HTMLElement): boolean {
  if (pinned === undefined) {
    try {
      pinned = preferenceStorage(root)?.getItem(PINNED) !== '0'
    } catch {
      pinned = true
    }
  }
  return pinned
}

export function writePinned(root: HTMLElement, value: boolean) {
  pinned = value
  try {
    preferenceStorage(root)?.setItem(PINNED, value ? '1' : '0')
  } catch {
    // The pin still works for this mount when storage is unavailable.
  }
  for (const listener of pinnedListeners) listener()
}

export function subscribePinned(listener: () => void) {
  pinnedListeners.add(listener)
  return () => {
    pinnedListeners.delete(listener)
  }
}

export function readMainMode(root: HTMLElement): MainMode {
  if (mainMode === undefined) {
    try {
      mainMode = preferenceStorage(root)?.getItem(MAIN_MODE) === 'floating' ? 'floating' : 'sidebar'
    } catch {
      mainMode = 'sidebar'
    }
  }
  return mainMode
}

export function writeMainMode(root: HTMLElement, mode: MainMode) {
  mainMode = mode
  try {
    preferenceStorage(root)?.setItem(MAIN_MODE, mode)
  } catch {
    // The mode still applies for this mount when storage is unavailable.
  }
}

export function readSideMode(root: HTMLElement): SideMode {
  if (sideMode === undefined) {
    try {
      sideMode = preferenceStorage(root)?.getItem(SIDE_MODE) === 'split' ? 'split' : 'floating'
    } catch {
      sideMode = 'floating'
    }
  }
  return sideMode
}

export function writeSideMode(root: HTMLElement, mode: SideMode) {
  sideMode = mode
  try {
    preferenceStorage(root)?.setItem(SIDE_MODE, mode)
  } catch {
    // The mode still applies for this mount when storage is unavailable.
  }
}

/** Whether a main conversation currently has its custom floating directory open. */
export function readMainFloating(root: HTMLElement, id: SessionId): boolean {
  if (mainFloatingMemory.has(id)) return true
  try {
    return storage(root)?.getItem(MAIN_FLOATING + id) === '1'
  } catch {
    return false
  }
}

export function writeMainFloating(root: HTMLElement, id: SessionId, open: boolean) {
  const changed = readMainFloating(root, id) !== open
  if (open) mainFloatingMemory.add(id)
  else mainFloatingMemory.delete(id)
  try {
    if (open) storage(root)?.setItem(MAIN_FLOATING + id, '1')
    else storage(root)?.removeItem(MAIN_FLOATING + id)
  } catch {
    // Keep the in-memory React state usable even without session storage.
  }
  if (changed) for (const listener of mainFloatingListeners) listener()
}

export function subscribeMainFloating(listener: () => void) {
  mainFloatingListeners.add(listener)
  return () => {
    mainFloatingListeners.delete(listener)
  }
}

export function readSidePaneBinding(root: HTMLElement, id: SessionId): StoredPaneBinding | undefined {
  try {
    const raw = storage(root)?.getItem(SIDE_PANE + id)
    if (!raw) return undefined
    const value = JSON.parse(raw) as Partial<StoredPaneBinding>
    if (
      typeof value.token !== 'string' ||
      typeof value.tabId !== 'string' ||
      typeof value.host !== 'string'
    ) {
      return undefined
    }
    return { token: value.token, tabId: value.tabId, host: value.host }
  } catch {
    return undefined
  }
}

export function writeSidePaneBinding(
  root: HTMLElement,
  id: SessionId,
  binding: StoredPaneBinding | undefined,
) {
  try {
    if (binding) {
      storage(root)?.setItem(SIDE_PANE + id, JSON.stringify(binding))
      storage(root)?.setItem(PANE_TOKEN + binding.host + ':' + binding.tabId, binding.token)
    } else storage(root)?.removeItem(SIDE_PANE + id)
  } catch {
    // Native pane membership remains authoritative for this mount.
  }
}

export function readPaneToken(root: HTMLElement, host: string, tabId: string) {
  try {
    return storage(root)?.getItem(PANE_TOKEN + host + ':' + tabId) ?? undefined
  } catch {
    return undefined
  }
}
