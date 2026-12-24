import type { Cleanup, State } from './types'

type Channel = { state: State; listeners: Set<Cleanup> }

// Keyed by an opaque per-open token, so closing a side conversation can drop
// its channel without touching another pane or retaining its DOM.
const channels = new Map<string, Channel>()
let serial = 0

export function createSidePane(token: string) {
  channels.set(token, { state: null, listeners: new Set() })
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
  if (!channel) return () => {}
  channel.listeners.add(notify)
  return () => {
    channel.listeners.delete(notify)
  }
}

export function closeSidePane(token: string) {
  const channel = channels.get(token)
  if (!channel) return
  channels.delete(token)
  channel.listeners.clear()
  channel.state = null
}

export function nextSidePaneToken() {
  serial += 1
  return `${Date.now().toString(36)}-${serial}`
}
