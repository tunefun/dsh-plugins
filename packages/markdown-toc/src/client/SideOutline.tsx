import * as React from 'react'
import { FloatingButton } from './FloatingButton'
import { sideOverlayLayer } from './geometry'
import { Icon } from './Icon'
import { OutlinePanel } from './OutlinePanel'
import type { LocaleKey, State } from './types'

type Translate = (key: LocaleKey) => string
type Props = {
  root: HTMLElement
  value: State
  open: boolean
  t: Translate
  jump: (el: HTMLElement) => void
  onOpen: () => void
  onClose: () => void
  autoCollapse: boolean
  onToggleAutoCollapse: () => void
  onSplit: () => void
}

/**
 * A side conversation already occupies the right Sidebar, so its outline is a
 * locally anchored drawer instead of another native tab.
 */
export function SideOutline({
  root,
  value,
  open,
  t,
  jump,
  onOpen,
  onClose,
  autoCollapse,
  onToggleAutoCollapse,
  onSplit,
}: Props) {
  const drawer = React.useRef<HTMLElement>(null)
  const close = React.useRef(onClose)
  close.current = onClose
  React.useLayoutEffect(() => {
    if (!open) return
    const el = drawer.current!
    const win = root.ownerDocument.defaultView!
    const composer = root.querySelector('[data-composer-seat]')
    function position() {
      const box = root.getBoundingClientRect()
      const edge = composer?.getBoundingClientRect().top
      const bottom = edge !== undefined && edge > box.top ? Math.min(edge, box.bottom) : box.bottom
      const width = Math.min(280, box.width - 24, Math.max(200, box.width * 0.52))
      const height = bottom - box.top - 24
      el.hidden = width < 160 || height < 140
      el.style.zIndex = String(sideOverlayLayer(root))
      el.style.width = `${Math.max(160, width)}px`
      el.style.left = `${box.right - Math.max(160, width) - 12}px`
      el.style.top = `${box.top + 12}px`
      el.style.height = `${Math.max(140, Math.min(height, 420))}px`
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
  }, [root, open])

  React.useEffect(() => {
    if (!open) return
    const doc = root.ownerDocument
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close.current()
    }
    doc.addEventListener('keydown', key)
    return () => doc.removeEventListener('keydown', key)
  }, [root, open])

  if (!open) {
    return value && 'items' in value ? (
      <FloatingButton root={root} label={t('open')} reopen={onOpen} layer="side" />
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
        .toc-side-tunefun>header button.toc-side-action{width:auto;min-width:26px;height:24px;padding:0 6px;font-size:11px;line-height:24px;white-space:nowrap}
        .toc-side-tunefun>header button.toc-side-toggle[aria-pressed="true"]{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 14%,transparent);color:var(--dsw-alias-brand-primary)}
        .toc-side-tunefun>nav{min-height:0;padding-top:6px}
      `}</style>
      <header>
        <span>
          <Icon />
          {t('title')}
        </span>
        <div>
          <button
            type="button"
            className="toc-side-action toc-side-toggle"
            title={t('autoCollapseTitle')}
            aria-pressed={autoCollapse}
            onClick={onToggleAutoCollapse}
          >
            {t('autoCollapse')}
          </button>
          <button
            type="button"
            className="toc-side-action"
            title={t('split')}
            aria-label={t('split')}
            onClick={onSplit}
          >
            {t('split')}
          </button>
          <button type="button" title={t('close')} aria-label={t('close')} onClick={onClose}>
            ×
          </button>
        </div>
      </header>
      <OutlinePanel value={value} t={t} jump={jump} style={{ height: 'auto', flex: 1 }} />
    </aside>
  )
}
