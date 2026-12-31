import * as React from 'react'
import type { LocaleKey, State } from './types'

type Translate = (key: LocaleKey) => string

type Props = {
  value: State
  t: Translate
  jump: (el: HTMLElement) => void
  style?: React.CSSProperties
}

export function OutlinePanel({ value, t, jump, style }: Props) {
  const nav = React.useRef<HTMLElement>(null)
  const outline = value && 'items' in value ? value : null
  const active = outline?.active ?? -1
  const row = value?.row
  React.useLayoutEffect(() => {
    const box = nav.current
    const selected = box?.querySelector('[aria-current]')
    if (!box || !selected) return
    const r = selected.getBoundingClientRect()
    const b = box.getBoundingClientRect()
    if (r.top < b.top || r.bottom > b.bottom) box.scrollTop += r.top - b.top - b.height / 3
  }, [active, row])

  const emptyMessage = !value ? t('empty') : !('items' in value) ? t(value.empty) : undefined
  const content = emptyMessage ? (
    <p
      style={{
        padding: 16,
        margin: 0,
        color: 'var(--dsw-alias-label-secondary)',
      }}
    >
      {emptyMessage}
    </p>
  ) : (
    <nav ref={nav} aria-label={t('title')} className="toc-tunefun">
      <style>{`
        .toc-tunefun{height:100%;min-height:0;overflow:auto;box-sizing:border-box;padding:12px;overscroll-behavior:contain}
        .toc-tunefun button{display:block;width:100%;box-sizing:border-box;margin:2px 0;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary);text-align:start;cursor:pointer;font:inherit;font-size:13px;line-height:1.55;overflow-wrap:anywhere;padding:7px 10px}
        .toc-tunefun button:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
        .toc-tunefun button:focus-visible{outline:2px solid var(--dsw-alias-brand-primary)}
        .toc-tunefun button[aria-current]{color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,currentColor 10%,transparent);box-shadow:inset 3px 0 currentColor}
      `}</style>
      {outline?.items.map(({ el, level, text }, i) => (
        <button
          key={i}
          type="button"
          dir="auto"
          aria-current={i === outline.active ? 'location' : undefined}
          style={{
            paddingInlineStart: 12 + (level - 1) * 14,
            paddingInlineEnd: 10,
            fontWeight: i === outline.active || level < 3 ? 600 : 400,
          }}
          onClick={() => jump(el)}
        >
          {text}
        </button>
      ))}
    </nav>
  )
  return (
    <div className="toc-shell-tunefun" style={style}>
      <style>{`.toc-shell-tunefun{position:relative;display:flex;flex-direction:column;height:100%;min-height:0}`}</style>
      {content}
    </div>
  )
}
