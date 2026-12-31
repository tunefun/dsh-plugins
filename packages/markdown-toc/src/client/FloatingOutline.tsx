import * as React from 'react'
import { FloatingButton } from './FloatingButton'
import { sideOverlayLayer } from './geometry'
import { Icon } from './Icon'
import { PinIcon, SidebarIcon, SplitIcon } from './ModeIcons'
import { OutlinePanel } from './OutlinePanel'
import type { Cleanup, LocaleKey, State } from './types'

type Translate = (key: LocaleKey) => string
type Props = {
  root: HTMLElement
  value: State
  open: boolean
  t: Translate
  jump: (el: HTMLElement) => void
  onOpen: () => void
  onClose: () => void
  pinned: boolean
  onTogglePinned: () => void
  dockLabel: string
  onDock: () => void
  layer: 'main' | 'side'
}

/**
 * A locally anchored, draggable outline. Main Chat and side conversations
 * share it; the `layer` distinguishes a normal chat from the right Sidebar.
 */
export function FloatingOutline({
  root,
  value,
  open,
  t,
  jump,
  onOpen,
  onClose,
  pinned,
  onTogglePinned,
  dockLabel,
  onDock,
  layer,
}: Props) {
  const drawer = React.useRef<HTMLElement>(null)
  const drag = React.useRef<{ left: number; top: number } | null>(null)
  const positionRef = React.useRef<() => void>(() => {})
  const stopDrag = React.useRef<Cleanup | undefined>(undefined)
  const programmaticScrollTop = React.useRef<number | null>(null)
  const close = React.useRef(onClose)
  close.current = onClose

  React.useEffect(
    () => () => {
      stopDrag.current?.()
      stopDrag.current = undefined
    },
    [],
  )

  React.useLayoutEffect(() => {
    if (!open) {
      stopDrag.current?.()
      stopDrag.current = undefined
      drag.current = null
      return
    }
    const el = drawer.current!
    const win = root.ownerDocument.defaultView!
    const composer = root.querySelector('[data-composer-seat]')
    function position() {
      const box = root.getBoundingClientRect()
      const edge = composer?.getBoundingClientRect().top
      const bottom = edge !== undefined && edge > box.top ? Math.min(edge, box.bottom) : box.bottom
      const rawWidth = Math.min(280, box.width - 24, Math.max(200, box.width * 0.52))
      const availableHeight = bottom - box.top - 24
      el.hidden = rawWidth < 160 || availableHeight < 140
      const width = Math.max(160, rawWidth)
      const height = Math.max(140, Math.min(availableHeight, 420))
      const minLeft = box.left + 8
      const maxLeft = Math.max(minLeft, box.right - width - 8)
      const minTop = box.top + 8
      const maxTop = Math.max(minTop, bottom - height - 8)
      const dragged = drag.current
      const left = dragged
        ? Math.min(maxLeft, Math.max(minLeft, dragged.left))
        : Math.max(minLeft, box.right - width - 12)
      const top = dragged ? Math.min(maxTop, Math.max(minTop, dragged.top)) : box.top + 12
      if (dragged) drag.current = { left, top }
      el.style.zIndex = String(layer === 'side' ? sideOverlayLayer(root) : 15)
      el.style.width = `${width}px`
      el.style.left = `${left}px`
      el.style.top = `${top}px`
      el.style.height = `${height}px`
    }
    positionRef.current = position
    const resize = new ResizeObserver(position)
    resize.observe(root)
    if (composer) resize.observe(composer)
    win.addEventListener('resize', position)
    position()
    return () => {
      resize.disconnect()
      win.removeEventListener('resize', position)
      positionRef.current = () => {}
      stopDrag.current?.()
      stopDrag.current = undefined
    }
  }, [root, open, layer])

  React.useEffect(() => {
    if (!open) return
    const doc = root.ownerDocument
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close.current()
    }
    doc.addEventListener('keydown', key)
    return () => doc.removeEventListener('keydown', key)
  }, [root, open])

  React.useEffect(() => {
    if (!open || pinned) return
    let previous = root.scrollTop
    const onScroll = () => {
      if (programmaticScrollTop.current !== null) {
        const target = programmaticScrollTop.current
        programmaticScrollTop.current = null
        if (root.scrollTop === target) {
          previous = target
          return
        }
      }
      if (root.scrollTop === previous) return
      previous = root.scrollTop
      close.current()
    }
    root.addEventListener('scroll', onScroll, { passive: true })
    return () => root.removeEventListener('scroll', onScroll)
  }, [root, open, pinned])

  function handleJump(el: HTMLElement) {
    jump(el)
    // A directory click scrolls the conversation programmatically. Keep the
    // outline open; only a subsequent reader scroll auto-collapses it.
    programmaticScrollTop.current = root.scrollTop
  }

  function startDrag(event: React.PointerEvent<HTMLElement>) {
    if (event.button !== 0) return
    const target = event.target as Element | null
    if (target && typeof target.closest === 'function' && target.closest('button')) return
    const el = drawer.current
    const win = root.ownerDocument.defaultView
    if (!el || !win) return
    const rect = el.getBoundingClientRect()
    const start = { x: event.clientX, y: event.clientY, left: rect.left, top: rect.top }
    stopDrag.current?.()
    drag.current = { left: rect.left, top: rect.top }
    const move = (moveEvent: PointerEvent) => {
      drag.current = {
        left: start.left + moveEvent.clientX - start.x,
        top: start.top + moveEvent.clientY - start.y,
      }
      positionRef.current()
    }
    const stop = () => {
      win.removeEventListener('pointermove', move)
      win.removeEventListener('pointerup', stop)
      win.removeEventListener('pointercancel', stop)
      stopDrag.current = undefined
    }
    win.addEventListener('pointermove', move)
    win.addEventListener('pointerup', stop)
    win.addEventListener('pointercancel', stop)
    stopDrag.current = stop
    event.preventDefault()
  }

  if (!open) {
    return value && 'items' in value ? (
      <FloatingButton root={root} label={t('open')} reopen={onOpen} layer={layer} />
    ) : null
  }
  return (
    <aside ref={drawer} className="toc-side-tunefun" aria-label={t('title')}>
      <style>{`
        .toc-side-tunefun{position:fixed;z-index:15;display:flex;flex-direction:column;min-height:0;overflow:hidden;border-radius:12px;border:1px solid color-mix(in srgb,var(--dsw-alias-label-secondary) 20%,transparent);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);box-shadow:0 8px 28px #0003}
        .toc-side-tunefun>header{display:flex;align-items:center;justify-content:space-between;gap:8px;flex:none;padding:10px 8px 8px 14px;font-size:13px;font-weight:600;border-bottom:1px solid color-mix(in srgb,var(--dsw-alias-label-secondary) 14%,transparent)}
        .toc-side-tunefun>header>span{display:inline-flex;align-items:center;gap:6px}
        .toc-side-tunefun>header>div{display:inline-flex;align-items:center;gap:2px}
        .toc-side-tunefun>header button{display:inline-grid;place-items:center;width:26px;height:26px;padding:0;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:18px;line-height:1;cursor:pointer}
        .toc-side-tunefun>header button:is(:hover,:focus-visible){background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
        .toc-side-tunefun>header button:focus-visible{outline:2px solid var(--dsw-alias-brand-primary)}
        .toc-side-tunefun>header button.toc-side-toggle[aria-pressed="true"]{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 14%,transparent);color:var(--dsw-alias-brand-primary)}
        .toc-side-tunefun>nav{min-height:0;padding-top:6px}
      `}</style>
      <header
        title={t('dragTitle')}
        onPointerDown={startDrag}
        style={{ cursor: 'grab', touchAction: 'none', userSelect: 'none' }}
      >
        <span>
          <Icon />
          {t('title')}
        </span>
        <div>
          <button
            type="button"
            className="toc-side-toggle"
            title={pinned ? t('unpinTitle') : t('pinTitle')}
            aria-label={t('pin')}
            aria-pressed={pinned}
            onClick={onTogglePinned}
          >
            <PinIcon />
          </button>
          <button type="button" title={dockLabel} aria-label={dockLabel} onClick={onDock}>
            {layer === 'side' ? <SplitIcon /> : <SidebarIcon />}
          </button>
          <button type="button" title={t('close')} aria-label={t('close')} onClick={onClose}>
            ×
          </button>
        </div>
      </header>
      <OutlinePanel value={value} t={t} jump={handleJump} style={{ height: 'auto', flex: 1 }} />
    </aside>
  )
}
