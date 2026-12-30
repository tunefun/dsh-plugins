import * as React from 'react'
import { sideOverlayLayer } from './geometry'
import { Icon } from './Icon'
import type { Cleanup } from './types'

type Props = { root: HTMLElement; label: string; reopen: Cleanup; layer?: 'main' | 'side' }

/** Anchored to the chat viewport's right edge, never inside the reading column. */
export function FloatingButton({ root, label, reopen, layer = 'main' }: Props) {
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
      el.style.zIndex = String(layer === 'side' ? sideOverlayLayer(root) : 10)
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
  }, [root, layer])
  return (
    <button
      ref={button}
      type="button"
      className="toc-open-tunefun"
      title={label}
      aria-label={label}
      onClick={reopen}
    >
      <style>{`
        .toc-open-tunefun:not([hidden]){position:fixed;z-index:10;transform:translate(-100%,-50%);display:grid;place-items:center;width:34px;height:34px;padding:0;border-radius:10px;border:1px solid color-mix(in srgb,currentColor 16%,transparent);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);box-shadow:0 2px 8px #0002;cursor:pointer;opacity:.65}
        .toc-open-tunefun:is(:hover,:focus-visible){opacity:1;color:var(--dsw-alias-brand-primary)}
        .toc-open-tunefun:focus-visible{outline:2px solid currentColor;outline-offset:2px}
      `}</style>
      <Icon />
    </button>
  )
}
