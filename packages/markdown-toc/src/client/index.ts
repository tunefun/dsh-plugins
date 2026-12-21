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

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    tunefunMarkdownToc: 'title' | 'open' | 'empty'
  }
}
type SessionId = Parameters<Context['sessions']['binding']>[0]
type Reply = { kind: string; data: { status: string; blocks: readonly { kind: string; text?: string }[] } }
type Nodes = ReadonlyMap<string, Reply>
type Heading = { el: HTMLElement; level: number; text: string }
type Outline = { root: HTMLElement; row: HTMLElement; items: Heading[]; active: number }
type Props = { sessionId: SessionId } & PropsLocale<'tunefunMarkdownToc'>
type ReaderProps = Props & {
  useChat: (select: (s: { nodes: Nodes }) => Nodes) => Nodes
  useDocumentPortal: () => React.ComponentType<React.PropsWithChildren>
}
type Cleanup = () => void
const h = React.createElement
const kind = '@tunefun/dsh-markdown-toc:outline'
const ns = 'tunefunMarkdownToc'
const assistant =
  '[data-chat-flow-kind="assistant-step"]:not([data-chat-group-part="reasoning"]):not([data-turn-process-hidden])'
const selectNodes = (s: { nodes: Nodes }) => s.nodes

function Icon() {
  return h(
    'svg',
    { width: 16, height: 16, viewBox: '0 0 20 20', fill: 'none', 'aria-hidden': true },
    h('path', {
      d: 'M3 4h14M3 8v7h3m-3-5h3m4 0h7m-7 5h5',
      stroke: 'currentColor',
      strokeWidth: 1.7,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
    }),
  )
}
function Title({ t }: Pick<Props, 't'>) {
  return h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 6 } }, h(Icon), t('title'))
}
// Count only assistant text, never reasoning, tool calls or message chrome.
function qualifies(node: Reply | undefined) {
  if (node?.kind !== 'assistant-step') return false
  let count = 0
  for (const block of node.data.blocks) {
    if (block.kind !== 'text' || !block.text) continue
    for (const char of block.text) if (!/\s/u.test(char) && ++count > 1000) return true
  }
  return false
}
// Use the chat renderer's own Markdown parse, including Setext headings.
// Anchors are element references: identical titles never share a target.
function outline(row: HTMLElement) {
  const items: Heading[] = []
  for (const el of row.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6')) {
    if (
      el.closest('pre,code,[data-variant="think"],[data-footnotes],[hidden]') ||
      !el.getClientRects().length
    )
      continue
    const text = el.textContent.trim() || el.querySelector('img')?.alt
    if (text) items.push({ el, level: Number(el.tagName[1]), text })
  }
  return items
}
function readingRow(root: HTMLElement, top: number, bottom: number, tail: boolean) {
  const focus = top + (bottom - top) * 0.32
  let best,
    distance = Infinity
  const rows = root.querySelectorAll<HTMLElement>(assistant)
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i]
    const r = row.getBoundingClientRect()
    if (!r.height || r.top >= bottom || r.bottom <= top) continue
    if (tail) return row
    const gap = Math.max(0, r.top - focus, focus - r.bottom)
    if (gap < distance) {
      best = row
      distance = gap
    }
    if (r.top <= focus) break
  }
  return best
}
function observe(
  root: HTMLElement,
  nodes: Nodes,
  update: (result: Outline | null) => void,
) {
  let frame = 0,
    dirty = true,
    previous: HTMLElement | undefined,
    items: Heading[] = [],
    active = -1
  const composer = root.querySelector('[data-composer-seat]')
  function measure() {
    frame = 0
    const bounds = root.getBoundingClientRect()
    const edge = composer?.getBoundingClientRect().top
    const bottom = edge !== undefined && edge > bounds.top ? Math.min(bounds.bottom, edge) : bounds.bottom
    const tail = root.scrollHeight - root.clientHeight - root.scrollTop < 3
    const row = readingRow(root, bounds.top, bottom, tail)
    const changed = previous !== row || dirty
    if (changed) {
      previous = row
      dirty = false
      items = row && qualifies(nodes.get(row.dataset.chatNodeKey ?? '')) ? outline(row) : []
    }
    if (!row || items.length < 3) {
      if (changed) update(null)
      active = -1
      return
    }
    let next = 0
    const line = bounds.top + Math.min(90, (bottom - bounds.top) * 0.2)
    for (let i = 1; i < items.length; i++) {
      if (items[i].el.getBoundingClientRect().top > (tail ? bottom : line)) break
      next = i
    }
    if (changed || active !== next) update({ row, items, active: next, root })
    active = next
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(measure)
  }
  const mutations = new MutationObserver((records) => {
    if (records.every((r) => composer?.contains(r.target))) return
    dirty = true
    schedule()
  })
  mutations.observe(root, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['hidden', 'data-turn-process-hidden', 'data-chat-node-key', 'data-chat-group-part'],
  })
  const resize = new ResizeObserver(schedule)
  resize.observe(root)
  if (composer) resize.observe(composer)
  root.addEventListener('scroll', schedule, { passive: true })
  root.addEventListener('load', schedule, true)
  schedule()
  return () => {
    mutations.disconnect()
    resize.disconnect()
    cancelAnimationFrame(frame)
    root.removeEventListener('scroll', schedule)
    root.removeEventListener('load', schedule, true)
  }
}

export const inject = ['slots', 'locale', 'sidebarRightTabs', 'sidebarRight', 'sessions']
export function apply(ctx: Context) {
  const bar = ctx.sidebarRight
  const listeners = new Set<Cleanup>()
  const readers = new Set<Cleanup>()
  // DSH owns the tab layout. This guard expires with the host session object.
  const handledStream = new WeakMap<object, string>()
  type State = (Outline & { id: SessionId }) | null
  let state: State = null,
    disposed = false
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
  function track(id: SessionId, root: HTMLElement, nodes: Nodes) {
    const detach = observe(root, nodes, (result) => {
      if (disposed || bar.mounted.getSnapshot() !== id) return
      if (!result) {
        // A short reply or an unmounted viewport must not change the saved layout.
        if (state?.root === root) publish(null)
        return
      }
      publish({ ...result, id })
      const key = result.row.dataset.chatNodeKey
      if (!key || nodes.get(key)?.data.status !== 'running') return
      const session = ctx.sessions.binding(id)?.session
      if (!session || handledStream.get(session) === key) return
      handledStream.set(session, key)
      if (!tabs(id).length) bar.openTab(kind)
    })
    return () => {
      detach()
      if (state?.root === root) publish(null)
    }
  }
  const watchTabs = (notify: Cleanup) => bar.openTabs.subscribe(notify)
  function FloatingButton({ root, label, reopen }: { root: HTMLElement; label: string; reopen: Cleanup }) {
    const button = React.useRef<HTMLButtonElement>(null)
    React.useLayoutEffect(() => {
      const el = button.current!
      const composer = root.querySelector('[data-composer-seat]')
      const win = root.ownerDocument.defaultView!
      function position() {
        const box = root.getBoundingClientRect()
        const edge = composer?.getBoundingClientRect().top
        const bottom = edge !== undefined && edge > box.top ? Math.min(edge, box.bottom) : box.bottom
        el.hidden = root.clientWidth < 56 || bottom - box.top < 48
        el.style.left = `${box.left + root.clientLeft + root.clientWidth - 12}px`
        el.style.top = `${(box.top + bottom) / 2}px`
      }
      const resize = new ResizeObserver(position)
      resize.observe(root)
      if (composer) resize.observe(composer)
      win.addEventListener('resize', position)
      position()
      return () => {
        resize.disconnect()
        win.removeEventListener('resize', position)
      }
    }, [root])
    return h(
      'button',
      {
        ref: button,
        type: 'button',
        className: 'toc-open-tunefun',
        title: label,
        'aria-label': label,
        onClick: reopen,
      },
      h(
        'style',
        null,
        `
              .toc-open-tunefun:not([hidden]){position:fixed;z-index:10;transform:translate(-100%,-50%);display:grid;place-items:center;width:34px;height:34px;padding:0;border-radius:10px;border:1px solid color-mix(in srgb,currentColor 16%,transparent);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);box-shadow:0 2px 8px #0002;cursor:pointer;opacity:.65}
              .toc-open-tunefun:is(:hover,:focus-visible){opacity:1;color:var(--dsw-alias-brand-primary)}
              .toc-open-tunefun:focus-visible{outline:2px solid currentColor;outline-offset:2px}
            `,
      ),
      h(Icon),
    )
  }
  function Reader({ sessionId, useChat, useDocumentPortal, t }: ReaderProps) {
    const Portal = useDocumentPortal()
    const marker = React.useRef<HTMLSpanElement>(null)
    const nodes = useChat(selectNodes)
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
      let release: Cleanup | undefined
      const sync = () => {
        release?.()
        release = undefined
        if (!disposed && bar.mounted.getSnapshot() === sessionId) release = track(sessionId, root, nodes)
      }
      const unsub = bar.mounted.subscribe(sync)
      sync()
      const cleanup = () => {
        if (readers.delete(cleanup)) {
          unsub()
          release?.()
        }
      }
      readers.add(cleanup)
      return cleanup
    }, [sessionId, nodes])
    const canOpen = !open && current?.id === sessionId && current?.root?.contains(marker.current)
    function reopen() {
      if (
        !disposed &&
        state?.id === sessionId &&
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
    const nav = React.useRef<HTMLElement>(null)
    const value = current?.id === sessionId ? current : null
    React.useLayoutEffect(() => {
      const box = nav.current
      const selected = box?.querySelector('[aria-current]')
      if (!box || !selected) return
      const r = selected.getBoundingClientRect(),
        b = box.getBoundingClientRect()
      if (r.top < b.top || r.bottom > b.bottom) box.scrollTop += r.top - b.top - b.height / 3
    }, [value?.active, value?.row])
    if (!value) return h('p', { style: { padding: 16, color: 'var(--dsw-alias-label-secondary)' } }, t('empty'))
    const { items, active, root } = value
    function jump(el: HTMLElement) {
      if (!el.isConnected || !root.contains(el) || sessionId !== bar.mounted.getSnapshot()) return
      root.scrollTo({
        top: root.scrollTop + el.getBoundingClientRect().top - root.getBoundingClientRect().top - 24,
        behavior: 'instant',
      })
    }
    return h(
      'nav',
      { ref: nav, 'aria-label': t('title'), className: 'toc-tunefun' },
      h(
        'style',
        null,
        `
              .toc-tunefun{height:100%;min-height:0;overflow:auto;box-sizing:border-box;padding:12px;overscroll-behavior:contain}
              .toc-tunefun button{display:block;width:100%;box-sizing:border-box;margin:2px 0;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary);text-align:start;cursor:pointer;font:inherit;font-size:13px;line-height:1.55;overflow-wrap:anywhere;padding:7px 10px}
              .toc-tunefun button:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
              .toc-tunefun button:focus-visible{outline:2px solid var(--dsw-alias-brand-primary)}
              .toc-tunefun button[aria-current]{color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,currentColor 10%,transparent);box-shadow:inset 3px 0 currentColor}
            `,
      ),
      items.map(({ el, level, text }, i) =>
        h(
          'button',
          {
            key: i,
            type: 'button',
            dir: 'auto',
            'aria-current': i === active ? 'location' : undefined,
            style: {
              paddingInlineStart: 12 + (level - 1) * 14,
              fontWeight: i === active || level < 3 ? 600 : 400,
            },
            onClick: () => jump(el),
          },
          text,
        ),
      ),
    )
  }
  ctx.effect(() => {
    const unregisterLocale = ctx.locale.register(ns, {
      zh: { title: '回复目录', open: '打开目录', empty: '当前回复没有可用目录。' },
      en: { title: 'Reply outline', open: 'Open outline', empty: 'No outline for the current reply.' },
    })
    const t = ctx.locale.bind(ns)
    const unregister = ctx.sidebarRightTabs.register({ id: kind, kind, title: () => t('title') })
    const body = ctx.slots.inject('sidebar.right.pane.tab', () =>
      ctx.slots.register({ name: 'sidebar.right.pane.tab', key: kind, locale: ns }, Body),
    )
    const title = ctx.slots.inject('sidebar.right.pane.tab.title', () =>
      ctx.slots.register({ name: 'sidebar.right.pane.tab.title', key: kind, locale: ns }, Title),
    )
    const reader = ctx.slots.inject('conversation.composer.dock', () =>
      ctx.slots.register({ name: 'conversation.composer.dock', id: kind, locale: ns }, Reader),
    )
    return () => {
      disposed = true
      for (const cleanup of readers) cleanup()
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
