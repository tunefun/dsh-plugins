import type { Context } from '@deepseek-ai/cordis'
import type { SidebarRightOpenTab } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { SessionId } from './types'

type Bar = Context['sidebarRight']
type TabId = SidebarRightOpenTab['tabId']

type InternalPane = {
  kind?: string
  id?: string
  host?: string
  tabs?: readonly unknown[]
}

type InternalSidebarStore = {
  getSnapshot?: () => {
    bySession?: Record<string, { layout?: { nodes?: Record<string, InternalPane> } }>
  }
  actions?: {
    dropTab?: (sessionId: SessionId, tabId: TabId, paneId: string, zone: 'center') => void
    focusTab?: (sessionId: SessionId, tabId: TabId, reveal?: boolean) => void
  }
}

function sessionFromResource(contentId: unknown): string | undefined {
  if (typeof contentId !== 'string') return undefined
  try {
    const url = new URL(contentId)
    if (url.protocol !== 'dsh-resource:') return undefined
    const parts = url.pathname.split('/').filter(Boolean)
    if (parts[0] !== 'session' || !parts[1]) return undefined
    return decodeURIComponent(parts[1])
  } catch {
    return undefined
  }
}

/**
 * Narrow adapter around the Sidebar Right API.
 *
 * Public APIs cover normal tabs. Two operations still need the runtime layout
 * store because DSH exposes no public equivalent: merging an emptied split
 * pane, and activating another side outline tab. Every private access lives
 * here, is feature-detected, and falls back to public tab operations.
 */
export function createSidebarAdapter(bar: Bar) {
  function internalStore(host: SessionId): InternalSidebarStore | undefined {
    return (
      bar as unknown as {
        adopted?: ReadonlyMap<SessionId, { store: InternalSidebarStore }>
      }
    ).adopted?.get(host)?.store
  }

  function internalLayout(host: SessionId) {
    return internalStore(host)?.getSnapshot?.()?.bySession?.[host]?.layout
  }

  /** True while a side-chat tab for this Session still exists in this host. */
  function hasSideChatTab(host: SessionId, id: SessionId) {
    return bar.openTabs
      .getSnapshot()
      .some((tab: SidebarRightOpenTab) => tab.sessionId === host && sessionFromResource(tab.contentId) === id)
  }

  function focusPaneTab(host: SessionId, tabId: TabId) {
    internalStore(host)?.actions?.focusTab?.(host, tabId, true)
  }

  function openOutlinePane(kind: string, token: string, host: SessionId) {
    const before = new Set(bar.openTabs.getSnapshot().map((tab: SidebarRightOpenTab) => tab.tabId))
    // Page params are supported by the runtime but missing from the older
    // public declaration this package compiles against.
    ;(
      bar.openTab as unknown as (
        kind: string,
        options: { preferNewPane: boolean; params: { token: string } },
      ) => void
    )(kind, { preferNewPane: true, params: { token } })
    return bar.openTabs
      .getSnapshot()
      .find(
        (tab: SidebarRightOpenTab) => tab.kind === kind && tab.sessionId === host && !before.has(tab.tabId),
      )
  }

  /**
   * Close native outline tabs. When an outline is alone in a split pane, first
   * move it into a surviving pane so dockkit merges the emptied split; closing
   * the last tab then collapses the column instead of leaving an empty panel.
   */
  function closeOutlineTabs(host: SessionId, tabIds: readonly TabId[]) {
    for (const tabId of tabIds) {
      const store = internalStore(host)
      const layout = store?.getSnapshot?.()?.bySession?.[host]?.layout
      const panes = Object.values(layout?.nodes ?? {}).filter(
        (pane) => pane?.kind === 'pane' && pane.host === 'dock' && Array.isArray(pane.tabs),
      )
      const owner = panes.find((pane) => pane.tabs!.includes(tabId))
      if (owner?.tabs?.length === 1 && panes.length > 1 && typeof store?.actions?.dropTab === 'function') {
        const target =
          panes.find((pane) => pane.id !== owner.id && (pane.tabs?.length ?? 0) > 0) ??
          panes.find((pane) => pane.id !== owner.id)
        if (target?.id) store.actions.dropTab(host, tabId, target.id, 'center')
      }
      bar.closeIn(host as SidebarRightOpenTab['sessionId'], tabId)
    }

    const layout = internalLayout(host)
    const remaining = layout?.nodes
      ? Object.values(layout.nodes).some(
          (pane) => pane?.kind === 'pane' && Array.isArray(pane.tabs) && pane.tabs.length > 0,
        )
      : bar.openTabs.getSnapshot().some((tab: SidebarRightOpenTab) => tab.sessionId === host)
    const control = bar as unknown as { isExpanded?: () => boolean; toggleExpanded?: () => void }
    if (
      !remaining &&
      bar.mounted.getSnapshot() === host &&
      control.isExpanded?.() &&
      control.toggleExpanded
    ) {
      control.toggleExpanded()
    }
  }

  return { hasSideChatTab, focusPaneTab, openOutlinePane, closeOutlineTabs }
}
