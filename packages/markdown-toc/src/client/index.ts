import * as React from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type { SidebarRightOpenTab } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { outlineFor } from './cache'
import { FloatingButton } from './FloatingButton'
import { observeHeadings } from './headingObserver'
import { OutlinePanel, Title as OutlineTitle } from './OutlinePanel'
import { completedFinalReplies, turnSignal } from './outline'
import { observeReplies } from './replyObserver'
import type { ChatState, Cleanup, LocaleKey, Nodes, OutlineData, SessionId, State } from './types'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    tunefunMarkdownToc: LocaleKey
  }
}

type Props = { sessionId: SessionId } & PropsLocale<'tunefunMarkdownToc'>
type UseChat = <S>(selector: (snapshot: ChatState) => S, equal?: (a: S, b: S) => boolean) => S
type ReaderProps = Props & {
  useChat: UseChat
  useDocumentPortal: () => React.ComponentType<React.PropsWithChildren>
}
type Tracker = { dispose: Cleanup; onSignal: (signal: string) => void }

const h = React.createElement
const kind = '@tunefun/dsh-markdown-toc:outline'
const ns = 'tunefunMarkdownToc'
const selectNodes = (state: ChatState) => state.nodes
const selectSignal = (state: ChatState) => turnSignal(state.timeline)

export const inject = ['slots', 'locale', 'sidebarRightTabs', 'sidebarRight', 'sessions']
export function apply(ctx: Context) {
  const bar = ctx.sidebarRight
  const listeners = new Set<Cleanup>()
  const readers = new Set<Cleanup>()
  let state: State = null
  let disposed = false

  const snapshot = () => state
  const subscribe = (fn: Cleanup) => {
    listeners.add(fn)
    return () => listeners.delete(fn)
  }
  function publish(value: State) {
    state = value
    listeners.forEach((fn) => fn())
  }
  function tabs(id?: SessionId): SidebarRightOpenTab[] {
    return bar.openTabs
      .getSnapshot()
      .filter((tab: SidebarRightOpenTab) => tab.kind === kind && (id === undefined || tab.sessionId === id))
  }
  function close(id?: SessionId) {
    for (const tab of tabs(id)) bar.closeIn(tab.sessionId, tab.tabId)
  }

  function track(id: SessionId, root: HTMLElement, nodes: Nodes, initialSignal: string): Tracker {
    let outlineData: OutlineData | undefined
    let selectedRow: HTMLElement | undefined
    let selectedNode: ReturnType<Nodes['get']>
    let active = 0
    let open = tabs(id).length > 0
    let previousSignal = initialSignal
    let autoFrame = 0
    let headingCleanup: Cleanup | undefined

    function stopHighlights() {
      headingCleanup?.()
      headingCleanup = undefined
    }
    function syncHighlights() {
      stopHighlights()
      if (!open || !outlineData?.eligible) return
      const items = outlineData.items
      headingCleanup = observeHeadings(root, items, (index) => {
        active = index
        if (state?.id === id && state.root === root && 'items' in state) publish({ ...state, active })
      })
    }
    function selectRow(row: HTMLElement | undefined) {
      if (disposed || bar.mounted.getSnapshot() !== id) return
      const node = row ? nodes.get(row.dataset.chatNodeKey ?? '') : undefined
      // Turn lifecycle notifications often leave the visible reply unchanged.
      if (row === selectedRow && node === selectedNode) return
      selectedRow = row
      selectedNode = node
      stopHighlights()
      active = 0
      outlineData = undefined
      if (!row) {
        publish(null)
        return
      }
      if (node?.kind !== 'assistant-step') {
        publish(null)
        return
      }
      // Never parse or show a reply while its final node is still absent.
      if (node.data.status === 'running' || node.data.finalNode === undefined) {
        publish({ id, root, row, empty: 'generating' })
        return
      }
      const data = outlineFor(row, node)
      if (!data.eligible) {
        publish({ id, root, row, empty: 'empty' })
        return
      }
      outlineData = data
      publish({ id, root, row, items: data.items, active: 0 })
      syncHighlights()
    }

    const replies = observeReplies(root, selectRow)
    const unwatch = bar.openTabs.subscribe(() => {
      if (disposed || bar.mounted.getSnapshot() !== id) return
      const next = tabs(id).length > 0
      if (next === open) return
      open = next
      if (open) syncHighlights()
      else stopHighlights()
    })

    function onSignal(next: string) {
      if (next === previousSignal) return
      const completed = completedFinalReplies(previousSignal, next)
      previousSignal = next
      if (autoFrame) cancelAnimationFrame(autoFrame)
      autoFrame = requestAnimationFrame(() => {
        autoFrame = 0
        if (disposed || bar.mounted.getSnapshot() !== id) return
        const row = replies.current()
        if (!row) return
        // The reply may have just become settled or interrupted. Refresh its
        // cache once; a later scroll only reuses this result.
        selectRow(row)
        const node = nodes.get(row.dataset.chatNodeKey ?? '')
        if (
          !completed.length ||
          !outlineData?.eligible ||
          node?.kind !== 'assistant-step' ||
          node.data.status !== 'settled' ||
          node.data.finalNode === undefined ||
          !completed.some(({ turn, seq }) => node.data.turn === turn && node.data.finalNode?.seq === seq)
        ) {
          return
        }
        if (!tabs(id).length) bar.openTab(kind)
      })
    }

    return {
      onSignal,
      dispose() {
        if (autoFrame) cancelAnimationFrame(autoFrame)
        autoFrame = 0
        stopHighlights()
        unwatch()
        replies.dispose()
        outlineData = undefined
        selectedRow = undefined
        selectedNode = undefined
        if (state?.root === root) publish(null)
      },
    }
  }

  const watchTabs = (notify: Cleanup) => bar.openTabs.subscribe(notify)

  function Reader({ sessionId, useChat, useDocumentPortal, t }: ReaderProps) {
    const Portal = useDocumentPortal()
    const marker = React.useRef<HTMLSpanElement>(null)
    const tracker = React.useRef<Tracker | null>(null)
    // The Node store is a stable per-key reader; do not subscribe to token text.
    const nodes = useChat(selectNodes)
    // Only Turn lifecycle transitions change this string, not streamed content.
    const signal = useChat(selectSignal)
    const signalRef = React.useRef(signal)
    signalRef.current = signal
    const current = React.useSyncExternalStore(subscribe, snapshot)
    const open = React.useSyncExternalStore(watchTabs, () => tabs(sessionId).length > 0)

    React.useEffect(() => {
      const root = marker.current?.closest<HTMLElement>('[data-conversation-scroll]')
      if (
        !sessionId ||
        !root ||
        root.closest<HTMLElement>('[data-conversation-content]')?.dataset.conversationVariant !== 'main'
      )
        return
      let release: Tracker | undefined
      const sync = () => {
        release?.dispose()
        release = undefined
        tracker.current = null
        if (!disposed && bar.mounted.getSnapshot() === sessionId) {
          release = track(sessionId, root, nodes, signalRef.current)
          tracker.current = release
        }
      }
      const unsub = bar.mounted.subscribe(sync)
      sync()
      const cleanup = () => {
        if (readers.delete(cleanup)) {
          unsub()
          release?.dispose()
          release = undefined
          tracker.current = null
        }
      }
      readers.add(cleanup)
      return cleanup
    }, [sessionId, nodes])

    React.useEffect(() => {
      tracker.current?.onSignal(signal)
    }, [signal])

    const canOpen =
      !open && current?.id === sessionId && 'items' in current && current.root.contains(marker.current)
    function reopen() {
      if (
        !disposed &&
        state?.id === sessionId &&
        'items' in state &&
        bar.mounted.getSnapshot() === sessionId &&
        !tabs(sessionId).length
      ) {
        bar.openTab(kind)
      }
    }
    return h(
      React.Fragment,
      null,
      h('span', { hidden: true, ref: marker }),
      canOpen && h(Portal, null, h(FloatingButton, { root: current.root, label: t('open'), reopen })),
    )
  }

  function Body({ sessionId, t }: Props) {
    const current = React.useSyncExternalStore(subscribe, snapshot)
    const value = current?.id === sessionId ? current : null
    function jump(el: HTMLElement) {
      if (!value || !el.isConnected || !value.root.contains(el) || sessionId !== bar.mounted.getSnapshot())
        return
      const root = value.root
      root.scrollTo({
        top: root.scrollTop + el.getBoundingClientRect().top - root.getBoundingClientRect().top - 24,
        behavior: 'instant',
      })
    }
    return h(OutlinePanel, { value, t, jump })
  }

  ctx.effect(() => {
    const unregisterLocale = ctx.locale.register(ns, {
      zh: {
        title: '回复目录',
        open: '打开目录',
        empty: '当前回复没有可用目录。',
        generating: '当前回复正在生成，完成后可查看目录。',
      },
      en: {
        title: 'Reply outline',
        open: 'Open outline',
        empty: 'No outline for the current reply.',
        generating: 'This reply is still generating. Its outline will be available when it finishes.',
      },
    })
    const t = ctx.locale.bind(ns)
    const unregister = ctx.sidebarRightTabs.register({ id: kind, kind, title: () => t('title') })
    const body = ctx.slots.inject('sidebar.right.pane.tab', () =>
      ctx.slots.register({ name: 'sidebar.right.pane.tab', key: kind, locale: ns }, Body),
    )
    const title = ctx.slots.inject('sidebar.right.pane.tab.title', () =>
      ctx.slots.register({ name: 'sidebar.right.pane.tab.title', key: kind, locale: ns }, OutlineTitle),
    )
    const reader = ctx.slots.inject('conversation.composer.dock', () =>
      ctx.slots.register({ name: 'conversation.composer.dock', id: kind, locale: ns }, Reader),
    )
    return () => {
      disposed = true
      for (const cleanup of [...readers]) cleanup()
      listeners.clear()
      state = null
      close()
      reader()
      title()
      body()
      unregister()
      unregisterLocale()
    }
  })
}
