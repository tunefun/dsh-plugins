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
import { FloatingButton } from './FloatingButton'
import { OutlinePanel, Title as OutlineTitle } from './OutlinePanel'
import { turnSignal } from './outline'
import {
  readAutoCollapse,
  readSideOpen,
  subscribeAutoCollapse,
  writeAutoCollapse,
  writeSideOpen,
} from './sidePreference'
import { closeSidePane, createSidePane, nextSidePaneToken, updateSidePane } from './sidePane'
import { SidePaneBody } from './SidePaneBody'
import { SideOutline } from './SideOutline'
import { createTracker, type Tracker } from './tracker'
import type { ChatState, Cleanup, LocaleKey, SessionId, State } from './types'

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
type Variant = 'main' | 'embedded'
type PaneBinding = {
  token: string
  tabId: SidebarRightOpenTab['tabId']
  host: SidebarRightOpenTab['sessionId']
}

const h = React.createElement
const kind = '@tunefun/dsh-markdown-toc:outline'
const sideKind = '@tunefun/dsh-markdown-toc:side'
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
    for (const tab of bar.openTabs
      .getSnapshot()
      .filter(
        (tab: SidebarRightOpenTab) =>
          (tab.kind === kind || tab.kind === sideKind) && (id === undefined || tab.sessionId === id),
      ))
      bar.closeIn(tab.sessionId, tab.tabId)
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
    const [mode, setMode] = React.useState<Variant | null>(null)
    const [sideState, setSideState] = React.useState<State>(null)
    const [sideOpen, setSideOpen] = React.useState(false)
    const sideOpenRef = React.useRef(false)
    const [sideRoot, setSideRoot] = React.useState<HTMLElement | null>(null)
    const [sideId, setSideId] = React.useState<SessionId | null>(null)
    const sideStateRef = React.useRef<State>(null)
    sideStateRef.current = sideState
    const [paneBinding, setPaneBinding] = React.useState<PaneBinding | null>(null)
    const paneRef = React.useRef<PaneBinding | null>(null)
    const [autoCollapse, setAutoCollapse] = React.useState(true)

    // Embedded conversations must not rerender when the main outline publishes.
    const current = React.useSyncExternalStore(subscribe, () => (mode === 'main' ? snapshot() : null))
    const open = React.useSyncExternalStore(watchTabs, () =>
      mode === 'main' ? tabs(sessionId).length > 0 : false,
    )
    const paneOpen = React.useSyncExternalStore(
      watchTabs,
      () =>
        paneBinding !== null &&
        bar.openTabs.getSnapshot().some((tab: SidebarRightOpenTab) => tab.tabId === paneBinding.tabId),
    )

    function changeSideOpen(next: boolean, root: HTMLElement) {
      if (sideOpenRef.current === next) return
      sideOpenRef.current = next
      setSideOpen(next)
      writeSideOpen(root, sessionId, next)
    }

    React.useEffect(() => {
      const foundRoot = marker.current?.closest<HTMLElement>('[data-conversation-scroll]')
      const variant = foundRoot?.closest<HTMLElement>('[data-conversation-content]')?.dataset
        .conversationVariant as Variant | undefined
      if (!sessionId || !foundRoot || (variant !== 'main' && variant !== 'embedded')) {
        setMode(null)
        return
      }
      const root: HTMLElement = foundRoot
      setMode(variant)
      let release: Tracker | undefined
      let unwatchMounted: Cleanup | undefined

      function clear() {
        const old = release
        release = undefined
        if (old && tracker.current === old) tracker.current = null
        old?.dispose()
        if (variant === 'main' && state?.root === root) publish(null)
      }

      function syncMain() {
        clear()
        if (disposed || bar.mounted.getSnapshot() !== sessionId) return
        release = createTracker({
          id: sessionId,
          root,
          nodes,
          initialSignal: signalRef.current,
          isActive: () => !disposed && bar.mounted.getSnapshot() === sessionId,
          isOpen: () => tabs(sessionId).length > 0,
          open: () => bar.openTab(kind),
          publish,
          subscribeOpen: (notify) => bar.openTabs.subscribe(notify),
        })
        tracker.current = release
      }

      function setupSide() {
        setPaneBinding(null)
        paneRef.current = null
        const saved = readSideOpen(root, sessionId)
        sideOpenRef.current = saved
        setSideOpen(saved)
        setSideRoot(root)
        setSideId(sessionId)
        setSideState(null)
        setAutoCollapse(readAutoCollapse(root))
        if (disposed) return
        release = createTracker({
          id: sessionId,
          root,
          nodes,
          initialSignal: signalRef.current,
          // A hidden sidebar tab may stay mounted. Do not trigger or paint into it.
          isActive: () => {
            if (disposed || !root.isConnected) return false
            if (paneRef.current) return true
            const rect = root.getBoundingClientRect()
            return rect.height > 0 && rect.width > 0
          },
          isOpen: () => sideOpenRef.current || paneRef.current !== null,
          open: () => changeSideOpen(true, root),
          publish: (value) => {
            sideStateRef.current = value
            setSideState(value)
            const binding = paneRef.current
            if (binding) updateSidePane(binding.token, value)
          },
        })
        tracker.current = release
        release.onOpenChange()
      }

      if (variant === 'main') {
        unwatchMounted = bar.mounted.subscribe(syncMain)
        syncMain()
      } else {
        setupSide()
      }

      const cleanup = () => {
        if (readers.delete(cleanup)) {
          unwatchMounted?.()
          if (variant === 'embedded' && paneRef.current) {
            const binding = paneRef.current
            paneRef.current = null
            closeSidePane(binding.token)
            if (bar.openTabs.getSnapshot().some((tab: SidebarRightOpenTab) => tab.tabId === binding.tabId)) {
              bar.closeIn(binding.host, binding.tabId)
            }
          }
          clear()
        }
      }
      readers.add(cleanup)
      return cleanup
    }, [sessionId, nodes])

    React.useEffect(() => {
      tracker.current?.onSignal(signal)
    }, [signal])

    React.useEffect(() => {
      if (mode !== 'embedded' || !sideRoot) return
      const update = () => setAutoCollapse(readAutoCollapse(sideRoot))
      update()
      return subscribeAutoCollapse(update)
    }, [mode, sideRoot])

    React.useEffect(() => {
      const binding = paneRef.current
      if (!binding || paneOpen) return
      paneRef.current = null
      closeSidePane(binding.token)
      setPaneBinding(null)
      tracker.current?.onOpenChange()
    }, [paneOpen, paneBinding])

    function reopenSide() {
      if (!sideRoot || sideId !== sessionId) return
      changeSideOpen(true, sideRoot)
      tracker.current?.onOpenChange()
    }
    function closeSide() {
      if (!sideRoot || sideId !== sessionId) return
      changeSideOpen(false, sideRoot)
      tracker.current?.onOpenChange()
    }
    function jumpSide(el: HTMLElement) {
      if (!sideRoot || sideId !== sessionId || !el.isConnected || !sideRoot.contains(el)) return
      sideRoot.scrollTo({
        top: sideRoot.scrollTop + el.getBoundingClientRect().top - sideRoot.getBoundingClientRect().top - 24,
        behavior: 'instant',
      })
      if (readAutoCollapse(sideRoot)) closeSide()
    }
    function toggleAutoCollapse() {
      if (!sideRoot) return
      writeAutoCollapse(sideRoot, !readAutoCollapse(sideRoot))
    }
    function moveSideToPane() {
      if (!sideRoot || sideId !== sessionId || paneRef.current) return
      const host = bar.mounted.getSnapshot()
      if (!host) return
      const before = new Set(bar.openTabs.getSnapshot().map((tab: SidebarRightOpenTab) => tab.tabId))
      const token = nextSidePaneToken()
      createSidePane(token)
      updateSidePane(token, sideStateRef.current)
      try {
        ;(
          bar.openTab as unknown as (
            kind: string,
            options: { preferNewPane: boolean; params: { token: string } },
          ) => void
        )(sideKind, { preferNewPane: true, params: { token } })
      } catch {
        closeSidePane(token)
        return
      }
      const opened = bar.openTabs
        .getSnapshot()
        .find(
          (tab: SidebarRightOpenTab) =>
            tab.kind === sideKind && tab.sessionId === host && !before.has(tab.tabId),
        )
      if (!opened) {
        closeSidePane(token)
        return
      }
      const binding = { token, tabId: opened.tabId, host: opened.sessionId }
      paneRef.current = binding
      setPaneBinding(binding)
      changeSideOpen(false, sideRoot)
      tracker.current?.onOpenChange()
    }

    const canOpen =
      mode === 'main' &&
      !open &&
      current?.id === sessionId &&
      'items' in current &&
      current.root.contains(marker.current)
    function reopenMain() {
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

    const children: React.ReactNode[] = [h('span', { key: 'marker', hidden: true, ref: marker })]
    if (canOpen) {
      children.push(
        h(
          Portal,
          { key: 'main' },
          h(FloatingButton, { root: current.root, label: t('open'), reopen: reopenMain }),
        ),
      )
    } else if (mode === 'embedded' && sideRoot && sideId === sessionId) {
      const value = sideState?.id === sessionId ? sideState : null
      if (!paneBinding && (sideOpen || (value && 'items' in value))) {
        children.push(
          h(
            Portal,
            { key: 'side' },
            h(SideOutline, {
              root: sideRoot,
              value,
              open: sideOpen,
              t,
              jump: jumpSide,
              onOpen: reopenSide,
              onClose: closeSide,
              autoCollapse,
              onToggleAutoCollapse: toggleAutoCollapse,
              onSplit: moveSideToPane,
            }),
          ),
        )
      }
    }
    return h(React.Fragment, null, ...children)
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
        close: '关闭目录',
        autoCollapse: '自动收起',
        autoCollapseTitle: '跳转标题后自动收起目录',
        split: '分栏',
        gone: '对应的侧边对话已关闭或不可用。',
        empty: '当前回复没有可用目录。',
        generating: '当前回复正在生成，完成后可查看目录。',
      },
      en: {
        title: 'Reply outline',
        open: 'Open outline',
        close: 'Close outline',
        autoCollapse: 'Auto-close',
        autoCollapseTitle: 'Close the outline after jumping to a heading',
        split: 'Split',
        gone: 'The side conversation for this outline is closed or unavailable.',
        empty: 'No outline for the current reply.',
        generating: 'This reply is still generating. Its outline will be available when it finishes.',
      },
    })
    const t = ctx.locale.bind(ns)
    const unregister = ctx.sidebarRightTabs.register({ id: kind, kind, title: () => t('title') })
    const unregisterSide = ctx.sidebarRightTabs.register({
      id: sideKind,
      kind: sideKind,
      multiple: true,
      title: () => t('title'),
    })
    const body = ctx.slots.inject('sidebar.right.pane.tab', () =>
      ctx.slots.register({ name: 'sidebar.right.pane.tab', key: kind, locale: ns }, Body),
    )
    const title = ctx.slots.inject('sidebar.right.pane.tab.title', () =>
      ctx.slots.register({ name: 'sidebar.right.pane.tab.title', key: kind, locale: ns }, OutlineTitle),
    )
    const sideBody = ctx.slots.inject('sidebar.right.pane.tab', () =>
      ctx.slots.register({ name: 'sidebar.right.pane.tab', key: sideKind, locale: ns }, SidePaneBody),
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
      sideBody()
      unregisterSide()
      unregister()
      unregisterLocale()
    }
  })
}
