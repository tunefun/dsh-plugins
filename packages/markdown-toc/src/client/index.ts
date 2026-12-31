import * as React from 'react'
import { createPortal } from 'react-dom'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { DockedOutline } from './DockedOutline'
import { FloatingOutline } from './FloatingOutline'
import { FloatingButton } from './FloatingButton'
import { turnSignal } from './outline'
import {
  readMainMode,
  readOpenMode,
  readPinned,
  readSideMode,
  subscribePinned,
  writeMode,
  writeOpenMode,
  writePinned,
  type OpenMode,
} from './sidePreference'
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

function sideRootVisible(root: HTMLElement) {
  if (!root.isConnected) return false
  const panel = root.closest<HTMLElement>('[data-sidebar-right-panel]')
  if (panel && !panel.hasAttribute('data-sidebar-right-open') && !root.closest('[data-dockkit-float]')) {
    return false
  }
  const rect = root.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return false
  const style = root.ownerDocument.defaultView?.getComputedStyle(root)
  return style?.display !== 'none' && style?.visibility !== 'hidden' && style?.visibility !== 'collapse'
}

const h = React.createElement
const kind = '@tunefun/dsh-markdown-toc:outline'
const ns = 'tunefunMarkdownToc'
const selectNodes = (state: ChatState) => state.nodes
const selectSignal = (state: ChatState) => turnSignal(state.timeline)

export const inject = ['slots', 'locale', 'sidebarRight']
export function apply(ctx: Context) {
  const bar = ctx.sidebarRight

  function Reader({ sessionId, useChat, useDocumentPortal, t }: ReaderProps) {
    const Portal = useDocumentPortal()
    const marker = React.useRef<HTMLSpanElement>(null)
    const tracker = React.useRef<Tracker | null>(null)
    const nodes = useChat(selectNodes)
    const signal = useChat(selectSignal)
    const signalRef = React.useRef(signal)
    signalRef.current = signal

    const [mode, setMode] = React.useState<Variant | null>(null)
    const [mainState, setMainState] = React.useState<State>(null)
    const [sideState, setSideState] = React.useState<State>(null)
    const [mainRoot, setMainRoot] = React.useState<HTMLElement | null>(null)
    const [sideRoot, setSideRoot] = React.useState<HTMLElement | null>(null)
    const [sideId, setSideId] = React.useState<SessionId | null>(null)
    const [sideVisible, setSideVisible] = React.useState(false)
    const [mainOpen, setMainOpen] = React.useState<OpenMode | undefined>(undefined)
    const [sideOpen, setSideOpen] = React.useState<OpenMode | undefined>(undefined)
    const mainOpenRef = React.useRef<OpenMode | undefined>(undefined)
    const sideOpenRef = React.useRef<OpenMode | undefined>(undefined)
    const [pinned, setPinned] = React.useState(true)
    let disposed = false

    function setMainMode(next: OpenMode | undefined, root: HTMLElement) {
      if (disposed) return
      mainOpenRef.current = next
      setMainOpen(next)
      writeOpenMode(root, 'main', sessionId, next)
      tracker.current?.onOpenChange()
    }
    function setSideMode(next: OpenMode | undefined, root: HTMLElement) {
      if (disposed) return
      sideOpenRef.current = next
      setSideOpen(next)
      writeOpenMode(root, 'side', sessionId, next)
      tracker.current?.onOpenChange()
    }

    React.useEffect(() => {
      const root = marker.current?.closest<HTMLElement>('[data-conversation-scroll]')
      const variant = root?.closest<HTMLElement>('[data-conversation-content]')?.dataset
        .conversationVariant as Variant | undefined
      if (!sessionId || !root || (variant !== 'main' && variant !== 'embedded')) {
        setMode(null)
        return
      }
      setMode(variant)
      setPinned(readPinned(root))
      const actual = readOpenMode(root, variant === 'main' ? 'main' : 'side', sessionId)
      let release: Tracker | undefined
      if (variant === 'main') {
        setMainRoot(root)
        setMainState(null)
        mainOpenRef.current = actual
        setMainOpen(actual)
        release = createTracker({
          id: sessionId,
          root,
          nodes,
          initialSignal: signalRef.current,
          isActive: () => !disposed && bar.mounted.getSnapshot() === sessionId,
          isOpen: () => mainOpenRef.current !== undefined,
          publish: setMainState,
        })
      } else {
        setSideRoot(root)
        setSideId(sessionId)
        setSideState(null)
        sideOpenRef.current = actual
        setSideOpen(actual)
        release = createTracker({
          id: sessionId,
          root,
          nodes,
          initialSignal: signalRef.current,
          isActive: () => !disposed && sideRootVisible(root),
          isOpen: () => sideOpenRef.current !== undefined,
          publish: setSideState,
        })
      }
      tracker.current = release
      release.onOpenChange()
      return () => {
        disposed = true
        release?.dispose()
        if (tracker.current === release) tracker.current = null
      }
    }, [sessionId, nodes])

    React.useLayoutEffect(() => {
      if (mode !== 'embedded' || !sideRoot) {
        setSideVisible(false)
        return
      }
      const panel = sideRoot.closest<HTMLElement>('[data-sidebar-right-panel]')
      const sessionRoot = sideRoot.closest<HTMLElement>('[data-sidebar-right-session]')
      const update = () => setSideVisible(sideRootVisible(sideRoot))
      update()
      const observer = new MutationObserver(update)
      if (panel) {
        observer.observe(panel, {
          attributes: true,
          attributeFilter: ['data-sidebar-right-open', 'data-sidebar-right-panel', 'class', 'style'],
        })
      }
      if (sessionRoot) {
        observer.observe(sessionRoot, { attributes: true, attributeFilter: ['hidden', 'class', 'style'] })
      }
      const resize = new ResizeObserver(update)
      resize.observe(sideRoot)
      return () => {
        observer.disconnect()
        resize.disconnect()
      }
    }, [mode, sideRoot])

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

    function openMain() {
      if (!mainRoot || mode !== 'main') return
      setMainMode(readMainMode(mainRoot), mainRoot)
    }
    function closeMain() {
      if (mainRoot) setMainMode(undefined, mainRoot)
    }
    function dockMain() {
      if (!mainRoot) return
      writeMode(mainRoot, 'main', 'docked')
      setMainMode('docked', mainRoot)
    }
    function floatMain() {
      if (!mainRoot) return
      writeMode(mainRoot, 'main', 'floating')
      setMainMode('floating', mainRoot)
    }
    function jumpMain(el: HTMLElement) {
      if (!mainRoot || !el.isConnected || !mainRoot.contains(el)) return
      mainRoot.scrollTo({
        top: mainRoot.scrollTop + el.getBoundingClientRect().top - mainRoot.getBoundingClientRect().top - 24,
        behavior: 'instant',
      })
    }

    function openSide() {
      if (!sideRoot || mode !== 'embedded') return
      setSideMode(readSideMode(sideRoot), sideRoot)
    }
    function closeSide() {
      if (sideRoot) setSideMode(undefined, sideRoot)
    }
    function dockSide() {
      if (!sideRoot) return
      writeMode(sideRoot, 'side', 'docked')
      setSideMode('docked', sideRoot)
    }
    function floatSide() {
      if (!sideRoot) return
      writeMode(sideRoot, 'side', 'floating')
      setSideMode('floating', sideRoot)
    }
    function jumpSide(el: HTMLElement) {
      if (!sideRoot || !el.isConnected || !sideRoot.contains(el)) return
      sideRoot.scrollTo({
        top: sideRoot.scrollTop + el.getBoundingClientRect().top - sideRoot.getBoundingClientRect().top - 24,
        behavior: 'instant',
      })
    }

    function togglePinned() {
      if (!pinnedRoot) return
      writePinned(pinnedRoot, !readPinned(pinnedRoot))
    }

    const sideContent = sideRoot?.closest<HTMLElement>('[data-conversation-content]')
    const sidePortal = (key: string, child: React.ReactNode) =>
      sideContent && !sideRoot?.closest('[data-dockkit-float]')
        ? createPortal(child, sideContent, key)
        : h(Portal, { key }, child)
    const children: React.ReactNode[] = [h('span', { key: 'marker', hidden: true, ref: marker })]
    if (mode === 'main' && mainRoot) {
      const value = mainState?.id === sessionId ? mainState : null
      if (mainOpen === 'docked') {
        children.push(
          h(
            Portal,
            { key: 'main-docked' },
            h(DockedOutline, {
              root: mainRoot,
              value,
              t,
              jump: jumpMain,
              onFloat: floatMain,
              onClose: closeMain,
              layer: 'main',
            }),
          ),
        )
      } else if (mainOpen === 'floating') {
        children.push(
          h(
            Portal,
            { key: 'main-floating' },
            h(FloatingOutline, {
              root: mainRoot,
              value,
              open: true,
              t,
              jump: jumpMain,
              onOpen: openMain,
              onClose: closeMain,
              pinned,
              onTogglePinned: togglePinned,
              dockLabel: t('dock'),
              dockTitle: t('dockTitle'),
              onDock: dockMain,
              layer: 'main',
            }),
          ),
        )
      } else if (value && 'items' in value) {
        children.push(
          h(
            Portal,
            { key: 'main' },
            h(FloatingButton, { root: mainRoot, label: t('open'), reopen: openMain }),
          ),
        )
      }
    } else if (mode === 'embedded' && sideRoot && sideId === sessionId && sideVisible) {
      const value = sideState?.id === sessionId ? sideState : null
      if (sideOpen === 'docked') {
        children.push(
          sidePortal(
            'side-docked',
            h(DockedOutline, {
              root: sideRoot,
              value,
              t,
              jump: jumpSide,
              onFloat: floatSide,
              onClose: closeSide,
              layer: 'side',
            }),
          ),
        )
      } else if (sideOpen === 'floating') {
        children.push(
          sidePortal(
            'side-floating',
            h(FloatingOutline, {
              root: sideRoot,
              value,
              open: true,
              t,
              jump: jumpSide,
              onOpen: openSide,
              onClose: closeSide,
              pinned,
              onTogglePinned: togglePinned,
              dockLabel: t('dock'),
              dockTitle: t('dockTitle'),
              onDock: dockSide,
              layer: 'side',
            }),
          ),
        )
      } else if (value && 'items' in value) {
        children.push(
          sidePortal(
            'side',
            h(FloatingButton, { root: sideRoot, label: t('open'), reopen: openSide, layer: 'side' }),
          ),
        )
      }
    }
    return h(React.Fragment, null, ...children)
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
        dock: '停靠',
        dockTitle: '停靠到会话右侧',
        float: '悬浮',
        floatTitle: '收回为可拖动的悬浮目录',
        dragTitle: '按住顶部手柄拖动目录',
        resizeWidth: '调整目录宽度',
        resizeWidthTitle: '向左或向右拖动调整目录宽度',
        resize: '调整悬浮目录大小',
        resizeTitle: '拖动任意边缘或右下角调整悬浮目录宽高',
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
        dock: 'Dock',
        dockTitle: 'Dock inside the conversation on the right',
        float: 'Float',
        floatTitle: 'Move back to a draggable floating outline',
        dragTitle: 'Drag the outline by the top handle',
        resizeWidth: 'Resize outline width',
        resizeWidthTitle: 'Drag left or right to resize the outline',
        resize: 'Resize floating outline',
        resizeTitle: 'Drag any edge or the bottom-right corner to resize the floating outline',
        empty: 'No outline for the current reply.',
        generating: 'This reply is still generating. Its outline will be available when it finishes.',
      },
    })
    const reader = ctx.slots.inject('conversation.composer.dock', () =>
      ctx.slots.register({ name: 'conversation.composer.dock', id: kind, locale: ns }, Reader),
    )
    return () => {
      reader()
      unregisterLocale()
    }
  })
}
