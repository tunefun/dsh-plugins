import * as React from 'react'
import { FloatingButton } from './FloatingButton'
import { sideOverlayLayer } from './geometry'
import { DockIcon, PinIcon } from './ModeIcons'
import { OutlinePanel } from './OutlinePanel'
import { outlineToolbarCss } from './OutlineToolbar'
import { readFloatingSize, writeFloatingSize } from './sidePreference'
import type { Cleanup, LocaleKey, State } from './types'

type Translate = (key: LocaleKey) => string
type ResizeDirection = 'left' | 'right' | 'top' | 'bottom' | 'corner'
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
  dockTitle: string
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
  dockTitle,
  onDock,
  layer,
}: Props) {
  const drawer = React.useRef<HTMLElement>(null)
  const drag = React.useRef<{ left: number; top: number } | null>(null)
  const positionRef = React.useRef<() => void>(() => {})
  const stopDrag = React.useRef<Cleanup | undefined>(undefined)
  const sizeRef = React.useRef<{ width: number; height: number } | null>(null)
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
    sizeRef.current = readFloatingSize(root, layer) ?? null
    function position() {
      const box = root.getBoundingClientRect()
      const edge = composer?.getBoundingClientRect().top
      const bottom = edge !== undefined && edge > box.top ? Math.min(edge, box.bottom) : box.bottom
      const rawWidth = Math.min(280, box.width - 24, Math.max(200, box.width * 0.52))
      const availableHeight = bottom - box.top - 24
      const rawAvailableWidth = box.width - 16
      const availableWidth = Math.max(160, rawAvailableWidth)
      el.hidden = rawAvailableWidth < 160 || availableHeight < 140
      const preferred = sizeRef.current
      const width = Math.min(availableWidth, Math.max(160, preferred?.width ?? rawWidth))
      const height = Math.min(
        Math.max(140, availableHeight),
        Math.max(140, preferred?.height ?? Math.max(140, Math.min(availableHeight, 420))),
      )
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

  function startResize(event: React.PointerEvent<HTMLElement>, direction: ResizeDirection) {
    if (event.button !== 0) return
    const el = drawer.current
    const win = root.ownerDocument.defaultView
    if (!el || !win) return
    const rect = el.getBoundingClientRect()
    const start = {
      x: event.clientX,
      y: event.clientY,
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
    }
    stopDrag.current?.()
    drag.current = { left: rect.left, top: rect.top }
    sizeRef.current = { width: rect.width, height: rect.height }
    const move = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - start.x
      const dy = moveEvent.clientY - start.y
      const resizeWidth = direction === 'left' || direction === 'right' || direction === 'corner'
      const resizeHeight = direction === 'top' || direction === 'bottom' || direction === 'corner'
      if (direction === 'left') drag.current = { left: start.left + dx, top: start.top }
      else if (direction === 'top') drag.current = { left: start.left, top: start.top + dy }
      sizeRef.current = {
        width: resizeWidth ? (direction === 'left' ? start.width - dx : start.width + dx) : start.width,
        height: resizeHeight ? (direction === 'top' ? start.height - dy : start.height + dy) : start.height,
      }
      positionRef.current()
    }
    const stop = () => {
      win.removeEventListener('pointermove', move)
      win.removeEventListener('pointerup', stop)
      win.removeEventListener('pointercancel', stop)
      stopDrag.current = undefined
      const width = Number.parseFloat(el.style.width)
      const height = Number.parseFloat(el.style.height)
      if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
        writeFloatingSize(root, layer, { width, height })
      }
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
    <aside ref={drawer} className="toc-side-tunefun toc-outline" aria-label={t('title')}>
      <style>{`
        .toc-side-tunefun{position:fixed;z-index:15;display:flex;flex-direction:column;min-height:0;overflow:visible;border-radius:12px;border:1px solid color-mix(in srgb,var(--dsw-alias-label-secondary) 20%,transparent);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);box-shadow:0 8px 28px #0003}
        .toc-side-drag{position:absolute;z-index:5;top:0;left:50%;width:24px;height:12px;margin-left:-12px;cursor:grab;touch-action:none;user-select:none}
        .toc-side-drag::after{content:"";position:absolute;left:50%;top:4px;width:16px;height:3px;margin-left:-8px;border-radius:3px;background:var(--dsw-alias-label-secondary);opacity:0;transition:opacity .12s}
        .toc-side-drag:is(:hover,:active)::after{opacity:.65}
        .toc-side-resize{position:absolute;z-index:4;touch-action:none;user-select:none}
        .toc-side-resize-left{top:14px;bottom:14px;left:-8px;width:8px;cursor:ew-resize}
        .toc-side-resize-right{top:14px;bottom:14px;right:-8px;width:8px;cursor:ew-resize}
        .toc-side-resize-top{top:-8px;left:14px;right:14px;height:8px;cursor:ns-resize}
        .toc-side-resize-bottom{left:14px;right:14px;bottom:-8px;height:8px;cursor:ns-resize}
        .toc-side-resize-corner{right:-8px;bottom:-8px;width:18px;height:18px;cursor:nwse-resize}
        ${outlineToolbarCss}
      `}</style>
      <OutlinePanel value={value} t={t} jump={handleJump} style={{ height: 'auto', flex: 1 }} />
      <div className="toc-side-drag" title={t('dragTitle')} onPointerDown={startDrag} />
      <div className="toc-tools">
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
        <button type="button" title={dockTitle} aria-label={dockLabel} onClick={onDock}>
          <DockIcon />
        </button>
        <button type="button" title={t('close')} aria-label={t('close')} onClick={onClose}>
          ×
        </button>
      </div>
      <div
        className="toc-side-resize toc-side-resize-left"
        role="separator"
        aria-orientation="vertical"
        aria-label={t('resize')}
        title={t('resizeTitle')}
        onPointerDown={(event) => startResize(event, 'left')}
      />
      <div
        className="toc-side-resize toc-side-resize-right"
        role="separator"
        aria-orientation="vertical"
        aria-label={t('resize')}
        title={t('resizeTitle')}
        onPointerDown={(event) => startResize(event, 'right')}
      />
      <div
        className="toc-side-resize toc-side-resize-top"
        role="separator"
        aria-orientation="horizontal"
        aria-label={t('resize')}
        title={t('resizeTitle')}
        onPointerDown={(event) => startResize(event, 'top')}
      />
      <div
        className="toc-side-resize toc-side-resize-bottom"
        role="separator"
        aria-orientation="horizontal"
        aria-label={t('resize')}
        title={t('resizeTitle')}
        onPointerDown={(event) => startResize(event, 'bottom')}
      />
      <div
        className="toc-side-resize toc-side-resize-corner"
        role="separator"
        aria-label={t('resize')}
        title={t('resizeTitle')}
        onPointerDown={(event) => startResize(event, 'corner')}
      />
    </aside>
  )
}
