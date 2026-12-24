import type { SessionId } from './types'

const PREFIX = '@tunefun/dsh-markdown-toc:side:'
const AUTO_COLLAPSE = '@tunefun/dsh-markdown-toc:auto-collapse'
let autoCollapse: boolean | undefined
const autoCollapseListeners = new Set<() => void>()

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

export function readAutoCollapse(root: HTMLElement): boolean {
  if (autoCollapse === undefined) {
    try {
      autoCollapse = preferenceStorage(root)?.getItem(AUTO_COLLAPSE) !== '0'
    } catch {
      autoCollapse = true
    }
  }
  return autoCollapse
}

export function writeAutoCollapse(root: HTMLElement, enabled: boolean) {
  autoCollapse = enabled
  try {
    preferenceStorage(root)?.setItem(AUTO_COLLAPSE, enabled ? '1' : '0')
  } catch {
    // The toggle still works for this mount when storage is unavailable.
  }
  for (const listener of autoCollapseListeners) listener()
}

export function subscribeAutoCollapse(listener: () => void) {
  autoCollapseListeners.add(listener)
  return () => {
    autoCollapseListeners.delete(listener)
  }
}
