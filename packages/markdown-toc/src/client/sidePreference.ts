import type { SessionId } from './types'

export type OpenMode = 'docked' | 'floating'
type Area = 'main' | 'side'
export type FloatingSize = { width: number; height: number }

const MAIN_MODE = '@tunefun/dsh-markdown-toc:mode:main'
const SIDE_MODE = '@tunefun/dsh-markdown-toc:mode:side'
const PINNED = '@tunefun/dsh-markdown-toc:pinned'
const OPEN = '@tunefun/dsh-markdown-toc:open:'
const DOCK_WIDTH = '@tunefun/dsh-markdown-toc:size:dock:'
const FLOATING_SIZE = '@tunefun/dsh-markdown-toc:size:floating:'

let pinned: boolean | undefined
const pinnedListeners = new Set<() => void>()

function storage(root: HTMLElement): Storage | undefined {
  try {
    return root.ownerDocument.defaultView?.sessionStorage
  } catch {
    return undefined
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

/** Main Chat defaults to the in-conversation dock. */
export function readMainMode(root: HTMLElement): OpenMode {
  try {
    return preferenceStorage(root)?.getItem(MAIN_MODE) === 'floating' ? 'floating' : 'docked'
  } catch {
    return 'docked'
  }
}

/** Side conversations default to floating. */
export function readSideMode(root: HTMLElement): OpenMode {
  try {
    const raw = preferenceStorage(root)?.getItem(SIDE_MODE)
    return raw === 'docked' ? 'docked' : 'floating'
  } catch {
    return 'floating'
  }
}

export function writeMode(root: HTMLElement, area: Area, mode: OpenMode) {
  try {
    preferenceStorage(root)?.setItem(area === 'main' ? MAIN_MODE : SIDE_MODE, mode)
  } catch {
    // The mode still applies for this mount when storage is unavailable.
  }
}

export function readDockWidth(root: HTMLElement, area: Area): number | undefined {
  try {
    const raw = preferenceStorage(root)?.getItem(DOCK_WIDTH + area)
    if (raw === null || raw === undefined) return undefined
    const width = Number(raw)
    return Number.isFinite(width) && width > 0 ? width : undefined
  } catch {
    return undefined
  }
}

export function writeDockWidth(root: HTMLElement, area: Area, width: number) {
  try {
    preferenceStorage(root)?.setItem(DOCK_WIDTH + area, String(Math.round(width)))
  } catch {
    // The width still applies for this mount when storage is unavailable.
  }
}

export function readFloatingSize(root: HTMLElement, area: Area): FloatingSize | undefined {
  try {
    const raw = preferenceStorage(root)?.getItem(FLOATING_SIZE + area)
    if (!raw) return undefined
    const size = JSON.parse(raw) as Partial<FloatingSize>
    return typeof size.width === 'number' &&
      Number.isFinite(size.width) &&
      size.width > 0 &&
      typeof size.height === 'number' &&
      Number.isFinite(size.height) &&
      size.height > 0
      ? { width: size.width, height: size.height }
      : undefined
  } catch {
    return undefined
  }
}

export function writeFloatingSize(root: HTMLElement, area: Area, size: FloatingSize) {
  try {
    preferenceStorage(root)?.setItem(
      FLOATING_SIZE + area,
      JSON.stringify({ width: Math.round(size.width), height: Math.round(size.height) }),
    )
  } catch {
    // The size still applies for this mount when storage is unavailable.
  }
}

/** Actual open mode for one conversation. Preferred mode is consulted only when reopening. */
export function readOpenMode(root: HTMLElement, area: Area, id: SessionId): OpenMode | undefined {
  try {
    const session = storage(root)
    if (!session) return undefined
    const raw = session.getItem(OPEN + area + ':' + id)
    return raw === 'docked' || raw === 'floating' ? raw : undefined
  } catch {
    return undefined
  }
}

export function writeOpenMode(root: HTMLElement, area: Area, id: SessionId, mode: OpenMode | undefined) {
  try {
    const session = storage(root)
    if (!session) return
    if (mode) session.setItem(OPEN + area + ':' + id, mode)
    else session.removeItem(OPEN + area + ':' + id)
  } catch {
    // The open mode still applies for this mount when storage is unavailable.
  }
}
