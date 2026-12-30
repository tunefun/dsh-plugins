import * as React from 'react'
import { ChevronIcon, CloseIcon } from './icons'
import type { LocaleKey } from './locales'
import { isElementVisible } from './resolve'
import { MAX_MATCHES, hiddenUntilFoundAncestors, searchConversation } from './search'

type Translate = (key: LocaleKey) => string
type HighlightRegistryLike = { set(name: string, value: object): void; delete(name: string): boolean }
type HighlightCtor = new (...ranges: Range[]) => object

const ALL_HIGHLIGHT = 'dsh-chat-search-match'
const CURRENT_HIGHLIGHT = 'dsh-chat-search-current'
const MUTATION_DELAY_MS = 120

function highlightApi(): { registry: HighlightRegistryLike; create: HighlightCtor } | undefined {
  const global = globalThis as unknown as {
    CSS?: { highlights?: HighlightRegistryLike }
    Highlight?: HighlightCtor
  }
  if (global.CSS?.highlights === undefined || typeof global.Highlight !== 'function') return undefined
  return { registry: global.CSS.highlights, create: global.Highlight }
}

function clearHighlights(): void {
  const api = highlightApi()
  api?.registry.delete(ALL_HIGHLIGHT)
  api?.registry.delete(CURRENT_HIGHLIGHT)
}

export interface FindBarProps {
  /** Increments whenever the entry opens or its shortcut fires again. */
  readonly request: number
  /** Text selected in the conversation when the shortcut fired, or null to keep the query. */
  readonly seed: string | null
  /** The selection the seed came from, so the bar starts on that match. */
  readonly selection: Range | null
  /** Scroll container of the conversation this bar belongs to. */
  readonly scrollRoot: HTMLElement | null
  readonly onClose: () => void
  readonly t: Translate
}

const BAR_CSS = `
::highlight(dsh-chat-search-match) {
  background-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 28%, transparent);
}
::highlight(dsh-chat-search-current) {
  background-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 58%, transparent);
  text-decoration: underline;
  text-decoration-thickness: 2px;
  text-underline-offset: 2px;
}
.dsh-chat-search-bar {
  position: fixed;
  z-index: 60;
  display: flex;
  align-items: center;
  gap: 4px;
  box-sizing: border-box;
  height: 38px;
  padding: 0 6px 0 10px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 12px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary);
  box-shadow: 0 6px 20px rgb(0 0 0 / 0.14), 0 1px 3px rgb(0 0 0 / 0.08);
  font-size: 13px;
  line-height: 20px;
}
.dsh-chat-search-input {
  flex: 1 1 150px;
  width: 170px;
  min-width: 40px;
  height: 28px;
  padding: 0 2px;
  border: 0;
  border-radius: 6px;
  outline: none;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
}
.dsh-chat-search-input:focus {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 1px;
}
.dsh-chat-search-input::placeholder {
  color: var(--dsw-alias-label-secondary);
  opacity: 1;
}
.dsh-chat-search-count {
  flex: none;
  min-width: 36px;
  padding: 0 2px;
  text-align: center;
  white-space: nowrap;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--dsw-alias-label-secondary);
}
.dsh-chat-search-button {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
}
.dsh-chat-search-button:is(:hover, :focus-visible):not(:disabled) {
  background: color-mix(in srgb, var(--dsw-alias-label-primary) 9%, transparent);
  color: var(--dsw-alias-label-primary);
}
.dsh-chat-search-button:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 1px;
}
.dsh-chat-search-button:disabled {
  opacity: 0.38;
  cursor: default;
}
.dsh-chat-search-bar[data-compact="true"] .dsh-chat-search-count {
  display: none;
}
`

function rangesOverlap(a: Range, b: Range): boolean {
  // START_TO_END compares this range's end with the source range's start;
  // END_TO_START compares this range's start with the source range's end.
  return a.compareBoundaryPoints(Range.START_TO_END, b) > 0
    && a.compareBoundaryPoints(Range.END_TO_START, b) < 0
}

/**
 * Scroll horizontally and vertically inside nested scrollable containers
 * (code blocks, wide tables, limited-height groups) so the match is visible.
 */
function scrollInner(root: HTMLElement, range: Range, view: Window): void {
  let element: Element | null = range.startContainer.nodeType === 1
    ? range.startContainer as Element
    : range.startContainer.parentElement
  while (element !== null && element !== root) {
    if ('scrollWidth' in element) {
      const box = element as HTMLElement
      const style = view.getComputedStyle(box)
      const canX = (style.overflowX === 'auto' || style.overflowX === 'scroll')
        && box.scrollWidth > box.clientWidth + 1
      const canY = (style.overflowY === 'auto' || style.overflowY === 'scroll')
        && box.scrollHeight > box.clientHeight + 1
      if (canX || canY) {
        const rects = range.getClientRects()
        const rect = rects.length > 0 ? rects[0] as DOMRect : range.getBoundingClientRect()
        const frame = box.getBoundingClientRect()
        if (canX && (rect.left < frame.left + 12 || rect.right > frame.right - 12)) {
          box.scrollLeft += rect.left - frame.left - Math.max(0, (box.clientWidth - rect.width) / 2)
        }
        if (canY && (rect.top < frame.top + 12 || rect.bottom > frame.bottom - 12)) {
          box.scrollTop += rect.top - frame.top - Math.max(0, (box.clientHeight - rect.height) / 2)
        }
      }
    }
    element = element.parentElement
  }
}

/**
 * Floating find bar for one conversation's rendered assistant replies.
 * @param props - request counter, conversation scrollport, close callback, and localized copy.
 * @returns the positioned find bar.
 */
export function FindBar({ request, seed, selection, scrollRoot, onClose, t }: FindBarProps) {
  const [query, setQuery] = React.useState(() => seed ?? '')
  const [status, setStatus] = React.useState({ total: 0, index: 0, truncated: false })
  const inputRef = React.useRef<HTMLInputElement>(null)
  const barRef = React.useRef<HTMLDivElement>(null)
  const scrollRootRef = React.useRef<HTMLElement | null>(null)
  const matchesRef = React.useRef<readonly Range[]>([])
  const indexRef = React.useRef(0)
  const queryRef = React.useRef('')
  const timerRef = React.useRef(0)
  const frameRef = React.useRef(0)
  const visibleRef = React.useRef(false)
  const selectOnQuery = React.useRef(false)
  const seedPending = React.useRef(seed !== null)
  const mountedRef = React.useRef(false)

  function updateStatus(total: number, index: number, truncated: boolean): void {
    setStatus(previous =>
      previous.total === total && previous.index === index && previous.truncated === truncated
        ? previous
        : { total, index, truncated })
  }

  function applyHighlights(index: number): void {
    const api = highlightApi()
    if (api === undefined) return
    const ranges = matchesRef.current
    if (ranges.length === 0) {
      api.registry.delete(ALL_HIGHLIGHT)
      api.registry.delete(CURRENT_HIGHLIGHT)
      return
    }
    api.registry.set(ALL_HIGHLIGHT, new api.create(...ranges))
    const current = ranges[index]
    if (current !== undefined) api.registry.set(CURRENT_HIGHLIGHT, new api.create(current))
    else api.registry.delete(CURRENT_HIGHLIGHT)
  }

  function compute(reset: boolean, scroll: boolean, useSelection = false): void {
    const root = scrollRootRef.current
    if (root === null) return
    const text = queryRef.current
    if (text.trim() === '') {
      matchesRef.current = []
      indexRef.current = 0
      clearHighlights()
      updateStatus(0, 0, false)
      return
    }
    const previous = reset ? undefined : matchesRef.current[indexRef.current]
    const previousNode = previous?.startContainer
    const previousOffset = previous?.startOffset
    const result = searchConversation(root, text, MAX_MATCHES)
    matchesRef.current = result.ranges
    let index = reset ? 0 : indexRef.current
    if (reset) {
      if (useSelection && selection !== null) {
        const found = result.ranges.findIndex(range => rangesOverlap(range, selection))
        if (found >= 0) index = found
      }
    } else if (previousNode !== undefined && previousOffset !== undefined) {
      const found = result.ranges.findIndex(
        range => range.startContainer === previousNode && range.startOffset === previousOffset,
      )
      if (found >= 0) index = found
    }
    if (index >= result.ranges.length) index = Math.max(0, result.ranges.length - 1)
    indexRef.current = index
    updateStatus(result.ranges.length, index, result.truncated)
    applyHighlights(index)
    // A selection-seeded open never moves the view; only explicit navigation does.
    if (scroll && result.ranges.length > 0 && !useSelection) {
      revealAndScroll(result.ranges[index] as Range)
    }
  }

  function revealAndScroll(range: Range): void {
    const root = scrollRootRef.current
    if (root === null) return
    const view = root.ownerDocument.defaultView ?? window
    const hidden = hiddenUntilFoundAncestors(range.startContainer, root)
    const scroll = (): void => {
      const rootRect = root.getBoundingClientRect()
      const rects = range.getClientRects()
      const rect = rects.length > 0 ? rects[0] as DOMRect : range.getBoundingClientRect()
      if (rect.width === 0 && rect.height === 0) return
      root.scrollTop = Math.max(0, root.scrollTop + rect.top - rootRect.top - rootRect.height * 0.35)
      scrollInner(root, range, view)
    }
    if (hidden.length === 0) {
      scroll()
      return
    }
    // Ask the chat's own searchable-hidden owner to reveal the collapsed subtree,
    // then measure after its React update has laid out.
    for (const element of hidden) element.dispatchEvent(new view.Event('beforematch'))
    view.requestAnimationFrame(() => {
      view.requestAnimationFrame(scroll)
    })
  }

  function step(delta: number): void {
    const total = matchesRef.current.length
    if (total === 0) return
    const next = (indexRef.current + delta + total) % total
    indexRef.current = next
    setStatus(previous => (previous.index === next ? previous : { ...previous, index: next }))
    applyHighlights(next)
    revealAndScroll(matchesRef.current[next] as Range)
  }

  function position(): void {
    const root = scrollRootRef.current
    const bar = barRef.current
    if (bar === null) return
    const view = root?.ownerDocument.defaultView ?? window
    if (root === null) {
      bar.style.top = '72px'
      bar.style.right = '24px'
      bar.style.maxWidth = `${Math.max(160, view.innerWidth - 16)}px`
      bar.style.visibility = 'visible'
      return
    }
    const rect = root.getBoundingClientRect()
    if (!isElementVisible(root)) {
      if (visibleRef.current) {
        onClose()
        return
      }
      bar.style.visibility = 'hidden'
      return
    }
    visibleRef.current = true
    bar.style.top = `${Math.max(8, rect.top + 12)}px`
    bar.style.right = `${Math.max(8, view.innerWidth - rect.right + 12)}px`
    const maxWidth = Math.max(160, Math.min(rect.width - 24, view.innerWidth - 16))
    bar.style.maxWidth = `${maxWidth}px`
    bar.dataset.compact = maxWidth < 250 ? 'true' : undefined
    bar.style.visibility = 'visible'
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>): void {
    if (event.key === 'Escape') {
      // Let the input method cancel its composition instead of closing the bar.
      if (event.nativeEvent.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      onClose()
      return
    }
    if (event.key === 'Enter' && event.target === inputRef.current && !event.nativeEvent.isComposing) {
      event.preventDefault()
      event.stopPropagation()
      step(event.shiftKey ? -1 : 1)
    }
  }

  // Position the bar (making it focusable) before the passive focus effect runs.
  React.useLayoutEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    scrollRootRef.current = scrollRoot
    const view = scrollRoot?.ownerDocument.defaultView ?? window
    let observer: MutationObserver | undefined
    let resize: ResizeObserver | undefined

    const schedule = (): void => {
      if (timerRef.current !== 0) return
      timerRef.current = view.setTimeout(() => {
        timerRef.current = 0
        if (frameRef.current !== 0) return
        frameRef.current = view.requestAnimationFrame(() => {
          frameRef.current = 0
          compute(false, false)
        })
      }, MUTATION_DELAY_MS)
    }

    if (scrollRoot !== null) {
      observer = new MutationObserver(schedule)
      observer.observe(scrollRoot, { subtree: true, childList: true, characterData: true })
      if (typeof ResizeObserver !== 'undefined') {
        resize = new ResizeObserver(position)
        resize.observe(scrollRoot)
        const parent = scrollRoot.parentElement
        if (parent !== null) resize.observe(parent)
      }
      view.addEventListener('resize', position)
    }
    position()

    return () => {
      observer?.disconnect()
      resize?.disconnect()
      view.removeEventListener('resize', position)
      if (timerRef.current !== 0) {
        view.clearTimeout(timerRef.current)
        timerRef.current = 0
      }
      if (frameRef.current !== 0) {
        view.cancelAnimationFrame(frameRef.current)
        frameRef.current = 0
      }
      clearHighlights()
      matchesRef.current = []
      scrollRootRef.current = null
      visibleRef.current = false
      const active = document.activeElement
      if (
        previous !== null && previous.isConnected
        && (active === null || active === document.body || barRef.current?.contains(active) === true)
      ) {
        previous.focus({ preventScroll: true })
      }
    }
    // `schedule`, `compute`, and `position` read refs and are recreated per render;
    // the effect re-binds only when the owning conversation scrollport changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollRoot])

  // Focus the field whenever the bar opens or its shortcut fires again.
  React.useEffect(() => {
    const input = inputRef.current
    if (input === null) return
    input.focus({ preventScroll: true })
    input.select()
  }, [request])

  // A selection carried by the shortcut replaces the query (or re-anchors the
  // same query to the new selection). Mounting is handled by the query effect.
  React.useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true
      return
    }
    if (seed === null) {
      seedPending.current = false
      return
    }
    if (queryRef.current === seed) {
      compute(true, false, true)
      return
    }
    seedPending.current = true
    selectOnQuery.current = true
    setQuery(seed)
  }, [request, seed])

  React.useEffect(() => {
    if (!selectOnQuery.current) return
    selectOnQuery.current = false
    const input = inputRef.current
    if (input === null) return
    input.focus({ preventScroll: true })
    input.select()
  }, [query])

  React.useEffect(() => {
    queryRef.current = query
    const useSelection = seedPending.current && query === seed
    compute(true, true, useSelection)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query])

  const count = query.trim() === ''
    ? ''
    : status.total === 0
      ? t('noMatches')
      : `${status.index + 1}/${status.total}${status.truncated ? '+' : ''}`

  return (
    <div
      ref={barRef}
      className="dsh-chat-search-bar"
      data-chat-search-bar=""
      role="search"
      aria-label={t('open')}
      style={{ visibility: 'hidden' }}
      onKeyDown={onKeyDown}
    >
      <style>{BAR_CSS}</style>
      <input
        ref={inputRef}
        className="dsh-chat-search-input"
        type="text"
        value={query}
        placeholder={t('placeholder')}
        aria-label={t('placeholder')}
        spellCheck={false}
        autoComplete="off"
        onChange={event => {
          seedPending.current = false
          setQuery(event.target.value)
        }}
      />
      <span className="dsh-chat-search-count" role="status" aria-live="polite">{count}</span>
      <button
        type="button"
        className="dsh-chat-search-button"
        title={t('previous')}
        aria-label={t('previous')}
        disabled={status.total === 0}
        onClick={() => { step(-1) }}
      >
        <ChevronIcon up />
      </button>
      <button
        type="button"
        className="dsh-chat-search-button"
        title={t('next')}
        aria-label={t('next')}
        disabled={status.total === 0}
        onClick={() => { step(1) }}
      >
        <ChevronIcon />
      </button>
      <button
        type="button"
        className="dsh-chat-search-button"
        title={t('close')}
        aria-label={t('close')}
        onClick={onClose}
      >
        <CloseIcon />
      </button>
    </div>
  )
}
