import * as React from 'react'
import { sideOverlayLayer } from './geometry'
import { FloatIcon } from './ModeIcons'
import { OutlinePanel } from './OutlinePanel'
import { outlineToolbarCss } from './OutlineToolbar'
import { readDockWidth, writeDockWidth } from './sidePreference'
import type { Cleanup, LocaleKey, State } from './types'

type Translate = (key: LocaleKey) => string
const MIN_WIDTH = 180
const MAX_WIDTH = 560
const EDGE_GAP = 4
const BODY_GAP = 8
const RESERVED_GAP = EDGE_GAP + BODY_GAP
type Props = {
  root: HTMLElement
  value: State
  t: Translate
  jump: (el: HTMLElement) => void
  onFloat: () => void
  onClose: () => void
  layer: 'main' | 'side'
}

/** Reserves a right-hand column inside the conversation and pushes its body left. */
export function DockedOutline({ root, value, t, jump, onFloat, onClose, layer }: Props) {
  const panel = React.useRef<HTMLElement>(null)
  const positionRef = React.useRef<() => void>(() => {})
  const desiredWidth = React.useRef<number | null>(null)
  const stopResize = React.useRef<Cleanup | undefined>(undefined)
  React.useLayoutEffect(() => {
    const el = panel.current!
    const content = root.closest<HTMLElement>('[data-conversation-content]')
    const win = root.ownerDocument.defaultView!
    const previousMargin = root.style.marginRight
    desiredWidth.current = readDockWidth(root, layer) ?? null
    function position() {
      const box = (content ?? root).getBoundingClientRect()
      const visible = box.width >= 360
      const maxWidth = visible ? Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, box.width - 260 - RESERVED_GAP)) : 0
      const defaultWidth = Math.min(320, box.width * 0.34, box.width - 260 - RESERVED_GAP)
      const width = visible
        ? Math.round(Math.min(maxWidth, Math.max(MIN_WIDTH, desiredWidth.current ?? defaultWidth)))
        : 0
      el.hidden = !visible
      el.style.width = `${width}px`
      el.style.left = `${box.right - width - EDGE_GAP}px`
      el.style.top = `${box.top + 4}px`
      el.style.height = `${Math.max(0, box.height - 8)}px`
      el.style.zIndex = String(layer === 'side' ? sideOverlayLayer(root) : 15)
      root.style.marginRight = visible ? `${width + RESERVED_GAP}px` : previousMargin
      if (content) {
        if (visible) {
          content.dataset.tocDockActive = ''
          content.style.setProperty('--toc-dock-shift', `${(width + RESERVED_GAP) / 2}px`)
        } else {
          delete content.dataset.tocDockActive
          content.style.removeProperty('--toc-dock-shift')
        }
      }
    }
    positionRef.current = position
    const resize = new ResizeObserver(position)
    if (content) resize.observe(content)
    resize.observe(root)
    win.addEventListener('resize', position)
    position()
    return () => {
      resize.disconnect()
      win.removeEventListener('resize', position)
      positionRef.current = () => {}
      stopResize.current?.()
      stopResize.current = undefined
      root.style.marginRight = previousMargin
      if (content) {
        delete content.dataset.tocDockActive
        content.style.removeProperty('--toc-dock-shift')
      }
    }
  }, [root, layer])

  function startResize(event: React.PointerEvent<HTMLElement>) {
    if (event.button !== 0) return
    const el = panel.current
    const win = root.ownerDocument.defaultView
    if (!el || !win) return
    const rect = el.getBoundingClientRect()
    const start = { x: event.clientX, width: rect.width }
    stopResize.current?.()
    const move = (moveEvent: PointerEvent) => {
      desiredWidth.current = start.width + start.x - moveEvent.clientX
      positionRef.current()
    }
    const stop = () => {
      win.removeEventListener('pointermove', move)
      win.removeEventListener('pointerup', stop)
      win.removeEventListener('pointercancel', stop)
      stopResize.current = undefined
      const width = Number.parseFloat(el.style.width)
      if (Number.isFinite(width) && width > 0) writeDockWidth(root, layer, width)
    }
    win.addEventListener('pointermove', move)
    win.addEventListener('pointerup', stop)
    win.addEventListener('pointercancel', stop)
    stopResize.current = stop
    event.preventDefault()
  }

  return (
    <aside ref={panel} className="toc-docked-tunefun toc-outline" aria-label={t('title')}>
      <style>{`
        .toc-docked-tunefun{position:fixed;display:flex;flex-direction:column;min-height:0;overflow:visible;border-radius:12px;border:1px solid color-mix(in srgb,var(--dsw-alias-label-secondary) 18%,transparent);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);box-shadow:0 4px 18px #0002}
        .toc-dock-resize{position:absolute;z-index:2;left:-8px;top:14px;bottom:14px;width:8px;cursor:ew-resize;touch-action:none;user-select:none}
        [data-conversation-content][data-toc-dock-active] [data-width-handle]{transform:translateX(calc(0px - var(--toc-dock-shift,0px)))}
        ${outlineToolbarCss}
      `}</style>
      <OutlinePanel value={value} t={t} jump={jump} style={{ height: 'auto', flex: 1 }} />
      <div className="toc-tools">
        <button type="button" title={t('floatTitle')} aria-label={t('float')} onClick={onFloat}>
          <FloatIcon />
        </button>
        <button type="button" title={t('close')} aria-label={t('close')} onClick={onClose}>
          ×
        </button>
      </div>
      <div
        className="toc-dock-resize"
        role="separator"
        aria-orientation="vertical"
        aria-label={t('resizeWidth')}
        title={t('resizeWidthTitle')}
        onPointerDown={startResize}
      />
    </aside>
  )
}
