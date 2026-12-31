import * as React from 'react'
import { Icon } from './Icon'
import type { LocaleKey, State } from './types'

type Translate = (key: LocaleKey) => string

export function Title({ t }: { t: Translate }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <Icon />
      {t('title')}
    </span>
  )
}

type Props = {
  value: State
  t: Translate
  jump: (el: HTMLElement) => void
  style?: React.CSSProperties
  action?: { label: string; title: string; icon?: React.ReactNode; onClick: () => void }
}

const actionStyle = `
  .toc-shell-tunefun{position:relative;display:flex;flex-direction:column;height:100%;min-height:0}
  .toc-float-action{position:absolute;z-index:1;top:8px;right:8px;display:grid;place-items:center;width:26px;height:26px;padding:0;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;line-height:1;cursor:pointer;opacity:.78}
  .toc-float-action:is(:hover,:focus-visible){background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
  .toc-float-action:focus-visible{outline:2px solid var(--dsw-alias-brand-primary)}
`

export function OutlinePanel({ value, t, jump, style, action }: Props) {
  const nav = React.useRef<HTMLElement>(null)
  const outline = value && 'items' in value ? value : null
  const active = outline?.active ?? -1
  const row = value?.row
  const actionButton = action ? (
    <button
      type="button"
      className="toc-float-action"
      title={action.title}
      aria-label={action.label}
      onClick={action.onClick}
    >
      {action.icon ?? action.label}
    </button>
  ) : null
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
        paddingInlineEnd: action ? 42 : 16,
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
            paddingInlineEnd: action ? 34 : 10,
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
      <style>{actionStyle}</style>
      {actionButton}
      {content}
    </div>
  )
}
