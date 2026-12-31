import type { Cleanup, State } from './types'

type Actions = { float: () => void }
type Channel = { state: State; listeners: Set<Cleanup>; actions?: Actions }

// Keyed by an opaque per-open token, so closing a side conversation can drop
// its channel without touching another pane or retaining its DOM.
const channels = new Map<string, Channel>()
const waiting = new Map<string, Set<Cleanup>>()
let serial = 0

export function createSidePane(token: string, actions?: Actions) {
  const existing = channels.get(token)
  if (existing) {
    if (actions) existing.actions = actions
    return
  }
  const listeners = waiting.get(token) ?? new Set<Cleanup>()
  waiting.delete(token)
  channels.set(token, { state: null, listeners, actions })
}

export function updateSidePane(token: string, state: State) {
  const channel = channels.get(token)
  if (!channel) return
  channel.state = state
  for (const listener of channel.listeners) listener()
}

export function readSidePane(token: string | undefined): State | undefined {
  return token === undefined ? undefined : channels.get(token)?.state
}

export function subscribeSidePane(token: string | undefined, notify: Cleanup): Cleanup {
  if (token === undefined) return () => {}
  const channel = channels.get(token)
  if (channel) {
    channel.listeners.add(notify)
    return () => {
      channel.listeners.delete(notify)
    }
  }
  let listeners = waiting.get(token)
  if (!listeners) {
    listeners = new Set()
    waiting.set(token, listeners)
  }
  listeners.add(notify)
  return () => {
    listeners.delete(notify)
    if (!listeners.size && waiting.get(token) === listeners) waiting.delete(token)
  }
}

export function closeSidePane(token: string) {
  const channel = channels.get(token)
  if (!channel) return
  channels.delete(token)
  const listeners = [...channel.listeners]
  channel.listeners.clear()
  channel.state = null
  channel.actions = undefined
  for (const listener of listeners) listener()
}

export function requestSidePaneFloat(token: string | undefined) {
  if (token !== undefined) channels.get(token)?.actions?.float()
}

export function nextSidePaneToken() {
  serial += 1
  return `${Date.now().toString(36)}-${serial}`
}

export function clearSidePanes() {
  for (const token of [...channels.keys()]) closeSidePane(token)
  waiting.clear()
}
