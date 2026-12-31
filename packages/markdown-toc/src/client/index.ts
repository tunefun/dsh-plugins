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
import { FloatingOutline } from './FloatingOutline'
import { FloatingButton } from './FloatingButton'
import { FloatIcon } from './ModeIcons'
import { OutlinePanel, Title as OutlineTitle } from './OutlinePanel'
import { turnSignal } from './outline'
import {
  readMainFloating,
  readMainMode,
  readPaneToken,
  readPinned,
  readSideMode,
  readSideOpen,
  readSidePaneBinding,
  subscribeMainFloating,
  subscribePinned,
  writeMainFloating,
  writeMainMode,
  writePinned,
  writeSideMode,
  writeSideOpen,
  writeSidePaneBinding,
} from './sidePreference'
import { clearSidePanes, closeSidePane, createSidePane, nextSidePaneToken, updateSidePane } from './sidePane'
import { SidePaneBody } from './SidePaneBody'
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
      dropTab?: (
        sessionId: SessionId,
        tabId: SidebarRightOpenTab['tabId'],
        paneId: string,
        zone: 'center',
      ) => void
      focusTab?: (sessionId: SessionId, tabId: SidebarRightOpenTab['tabId'], reveal?: boolean) => void
    }
  }
  function internalSidebarStore(host: SessionId): InternalSidebarStore | undefined {
    return (
      bar as unknown as {
        adopted?: ReadonlyMap<SessionId, { store: InternalSidebarStore }>
      }
    ).adopted?.get(host)?.store
  }
  function internalLayout(host: SessionId) {
    return internalSidebarStore(host)?.getSnapshot?.()?.bySession?.[host]?.layout
  }
  function sideChatTabOpen(host: SessionId, id: SessionId) {
    const segment = `/session/${encodeURIComponent(id)}`
    return bar.openTabs.getSnapshot().some((tab: SidebarRightOpenTab) => {
      if (tab.sessionId !== host || typeof tab.contentId !== 'string') return false
      const index = tab.contentId.indexOf(segment)
      if (index < 0) return false
      const next = tab.contentId[index + segment.length]
      return next === undefined || next === '?' || next === '/' || next === '#'
    })
  }

  /**
   * Close native outline tabs. If a directory is alone in a split pane, first
   * move it into a surviving pane so dockkit merges the emptied split; closing
   * the final tab then collapses the column instead of leaving an empty panel.
   */
  function closeNativeOutline(host: SessionId, tabIds: readonly SidebarRightOpenTab['tabId'][]) {
    for (const tabId of tabIds) {
      const store = internalSidebarStore(host)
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
    const [mainRoot, setMainRoot] = React.useState<HTMLElement | null>(null)
    const [sideRoot, setSideRoot] = React.useState<HTMLElement | null>(null)
    const [sideId, setSideId] = React.useState<SessionId | null>(null)
    const sideStateRef = React.useRef<State>(null)
    sideStateRef.current = sideState
    const [paneBinding, setPaneBinding] = React.useState<PaneBinding | null>(null)
    const paneRef = React.useRef<PaneBinding | null>(null)
    const [pinned, setPinned] = React.useState(false)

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
    const mainFloating = React.useSyncExternalStore(
      subscribeMainFloating,
      () => mode === 'main' && mainRoot !== null && readMainFloating(mainRoot, sessionId),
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
        if (disposed || bar.mounted.getSnapshot() !== sessionId) {
          setMainRoot(null)
          return
        }
        setMainRoot(root)
        if (tabs(sessionId).length > 0 && readMainFloating(root, sessionId)) {
          writeMainFloating(root, sessionId, false)
        }
        release = createTracker({
          id: sessionId,
          root,
          nodes,
          initialSignal: signalRef.current,
          isActive: () => !disposed && bar.mounted.getSnapshot() === sessionId,
          isOpen: () => tabs(sessionId).length > 0 || readMainFloating(root, sessionId),
          publish,
          subscribeOpen: (notify) => bar.openTabs.subscribe(notify),
        })
        tracker.current = release
      }

      function setupSide() {
        setPaneBinding(null)
        paneRef.current = null
        setSideRoot(root)
        setSideId(sessionId)
        setSideState(null)
        setPinned(readPinned(root))
        const savedBinding = readSidePaneBinding(root, sessionId)
        let existing = savedBinding
          ? bar.openTabs
              .getSnapshot()
              .find(
                (tab: SidebarRightOpenTab) =>
                  tab.kind === sideKind &&
                  String(tab.tabId) === savedBinding.tabId &&
                  tab.sessionId === savedBinding.host,
              )
          : undefined
        const host = bar.mounted.getSnapshot()
        if (!existing && host) {
          existing = bar.openTabs
            .getSnapshot()
            .find((tab: SidebarRightOpenTab) => tab.kind === sideKind && tab.sessionId === host)
        }
        const token = existing
          ? savedBinding &&
            existing.sessionId === savedBinding.host &&
            String(existing.tabId) === savedBinding.tabId
            ? savedBinding.token
            : readPaneToken(root, existing.sessionId, String(existing.tabId))
          : undefined
        if (existing && token) {
          const binding = { token, tabId: existing.tabId, host: existing.sessionId }
          createSidePane(binding.token, { float: () => undockSideToFloating(root) })
          paneRef.current = binding
          setPaneBinding(binding)
          writeSidePaneBinding(root, sessionId, {
            token,
            tabId: String(existing.tabId),
            host: String(existing.sessionId),
          })
          if (host === existing.sessionId) {
            internalSidebarStore(existing.sessionId)?.actions?.focusTab?.(
              existing.sessionId,
              existing.tabId,
              true,
            )
          }
          sideOpenRef.current = false
          setSideOpen(false)
          writeSideOpen(root, sessionId, false)
        } else {
          if (savedBinding) writeSidePaneBinding(root, sessionId, undefined)
          const saved = readSideOpen(root, sessionId)
          sideOpenRef.current = saved
          setSideOpen(saved)
        }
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
            if (
              !disposed &&
              (bar.mounted.getSnapshot() !== binding.host || sideChatTabOpen(binding.host, sessionId))
            ) {
              // Switching either the main conversation or the active side-chat
              // tab keeps the pane and its saved binding. Drop DOM state until
              // this side conversation mounts again.
              updateSidePane(binding.token, null)
            } else {
              writeSidePaneBinding(root, sessionId, undefined)
              closeSidePane(binding.token)
              if (
                bar.openTabs.getSnapshot().some((tab: SidebarRightOpenTab) => tab.tabId === binding.tabId)
              ) {
                bar.closeIn(binding.host, binding.tabId)
              }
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

    const pinnedRoot = mode === 'main' ? mainRoot : sideRoot
    React.useEffect(() => {
      if (!pinnedRoot) return
      const update = () => setPinned(readPinned(pinnedRoot))
      update()
      return subscribePinned(update)
    }, [pinnedRoot])

    React.useEffect(() => {
      const binding = paneBinding
      if (!binding || paneOpen) return
      paneRef.current = null
      if (sideRoot) writeSidePaneBinding(sideRoot, sessionId, undefined)
      closeSidePane(binding.token)
      setPaneBinding(null)
      tracker.current?.onOpenChange()
    }, [paneOpen, paneBinding, sideRoot, sessionId])

    React.useEffect(() => {
      if (mode !== 'main' || !mainRoot || !open || !mainFloating) return
      // A native sidebar tab is already open for this Session; it wins and
      // the floating copy is closed without changing the remembered mode.
      writeMainFloating(mainRoot, sessionId, false)
      tracker.current?.onOpenChange()
    }, [mode, mainRoot, open, mainFloating, sessionId])

    function reopenSide() {
      if (!sideRoot || sideId !== sessionId) return
      if (readSideMode(sideRoot) === 'split') {
        moveSideToPane()
        return
      }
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
    }
    function togglePinned() {
      if (!pinnedRoot) return
      writePinned(pinnedRoot, !readPinned(pinnedRoot))
    }
    function moveSideToPane() {
      if (!sideRoot || sideId !== sessionId || paneRef.current) return
      const host = bar.mounted.getSnapshot()
      if (!host) return
      const before = new Set(bar.openTabs.getSnapshot().map((tab: SidebarRightOpenTab) => tab.tabId))
      const token = nextSidePaneToken()
      createSidePane(token, { float: () => undockSideToFloating(sideRoot) })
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
      writeSidePaneBinding(sideRoot, sessionId, {
        token,
        tabId: String(opened.tabId),
        host: String(opened.sessionId),
      })
      writeSideMode(sideRoot, 'split')
      changeSideOpen(false, sideRoot)
      tracker.current?.onOpenChange()
    }
    function undockSideToFloating(root: HTMLElement) {
      const binding = paneRef.current
      if (!binding) return
      writeSideMode(root, 'floating')
      writeSidePaneBinding(root, sessionId, undefined)
      closeSidePane(binding.token)
      paneRef.current = null
      setPaneBinding(null)
      if (bar.openTabs.getSnapshot().some((tab: SidebarRightOpenTab) => tab.tabId === binding.tabId)) {
        closeNativeOutline(binding.host, [binding.tabId])
      }
      changeSideOpen(true, root)
      tracker.current?.onOpenChange()
    }

    function closeMainFloating() {
      if (!mainRoot) return
      writeMainFloating(mainRoot, sessionId, false)
      tracker.current?.onOpenChange()
    }
    function openMain() {
      if (disposed || mode !== 'main' || !mainRoot || bar.mounted.getSnapshot() !== sessionId) return
      if (readMainMode(mainRoot) === 'floating') {
        writeMainFloating(mainRoot, sessionId, true)
        tracker.current?.onOpenChange()
      } else if (!tabs(sessionId).length) {
        bar.openTab(kind)
      }
    }
    function dockMainToSidebar() {
      if (!mainRoot) return
      writeMainMode(mainRoot, 'sidebar')
      bar.openTab(kind)
      writeMainFloating(mainRoot, sessionId, false)
      tracker.current?.onOpenChange()
    }
    function jumpMainFloating(el: HTMLElement) {
      if (!mainRoot || !el.isConnected || !mainRoot.contains(el)) return
      mainRoot.scrollTo({
        top: mainRoot.scrollTop + el.getBoundingClientRect().top - mainRoot.getBoundingClientRect().top - 24,
        behavior: 'instant',
      })
    }

    const canOpen =
      mode === 'main' &&
      !open &&
      !mainFloating &&
      current?.id === sessionId &&
      'items' in current &&
      current.root.contains(marker.current)

    const children: React.ReactNode[] = [h('span', { key: 'marker', hidden: true, ref: marker })]
    if (mode === 'main' && mainRoot && mainFloating) {
      const value = current?.id === sessionId ? current : null
      children.push(
        h(
          Portal,
          { key: 'main-floating' },
          h(FloatingOutline, {
            root: mainRoot,
            value,
            open: true,
            t,
            jump: jumpMainFloating,
            onOpen: openMain,
            onClose: closeMainFloating,
            pinned,
            onTogglePinned: togglePinned,
            dockLabel: t('sidebarMode'),
            onDock: dockMainToSidebar,
            layer: 'main',
          }),
        ),
      )
    } else if (canOpen) {
      children.push(
        h(
          Portal,
          { key: 'main' },
          h(FloatingButton, { root: current.root, label: t('open'), reopen: openMain }),
        ),
      )
    } else if (mode === 'embedded' && sideRoot && sideId === sessionId) {
      const value = sideState?.id === sessionId ? sideState : null
      if (!paneBinding && (sideOpen || (value && 'items' in value))) {
        children.push(
          h(
            Portal,
            { key: 'side' },
            h(FloatingOutline, {
              root: sideRoot,
              value,
              open: sideOpen,
              t,
              jump: jumpSide,
              onOpen: reopenSide,
              onClose: closeSide,
              pinned,
              onTogglePinned: togglePinned,
              dockLabel: t('split'),
              onDock: moveSideToPane,
              layer: 'side',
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
    function floatMain() {
      if (!value) return
      writeMainMode(value.root, 'floating')
      closeNativeOutline(
        sessionId,
        tabs(sessionId).map((tab) => tab.tabId),
      )
      writeMainFloating(value.root, sessionId, true)
    }
    return h(OutlinePanel, {
      value,
      t,
      jump,
      action: value
        ? { label: t('float'), title: t('floatTitle'), icon: h(FloatIcon), onClick: floatMain }
        : undefined,
    })
  }

  ctx.effect(() => {
    const unregisterLocale = ctx.locale.register(ns, {
      zh: {
        title: '回复目录',
        open: '打开目录',
        close: '关闭目录',
        pin: '固定目录',
        pinTitle: '固定目录，滚动正文时保持打开',
        unpinTitle: '取消固定，滚动正文时自动收起',
        split: '分栏',
        sidebarMode: '侧栏',
        float: '悬浮',
        floatTitle: '收回为可拖动的悬浮目录',
        dragTitle: '按住标题栏拖动目录',
        gone: '对应的侧边对话已关闭或不可用。',
        empty: '当前回复没有可用目录。',
        generating: '当前回复正在生成，完成后可查看目录。',
      },
      en: {
        title: 'Reply outline',
        open: 'Open outline',
        close: 'Close outline',
        pin: 'Pin outline',
        pinTitle: 'Pin the outline so it stays open while scrolling the page',
        unpinTitle: 'Unpin to auto-close the outline when the page scrolls',
        split: 'Split',
        sidebarMode: 'Sidebar',
        float: 'Float',
        floatTitle: 'Move back to a draggable floating outline',
        dragTitle: 'Drag the outline by its header',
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
      clearSidePanes()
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
