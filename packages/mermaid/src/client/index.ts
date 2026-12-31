/**
 * Client half of the Mermaid bundle: a fence layer for the Chat Markdown flow.
 *
 * `ChatView` sends every fence that names a language to
 * `conversation.chat.markdown.fence`, keyed by the lowercased language, with the
 * plain code block as its content. A layer registered under the `mermaid` key
 * that omits `children` replaces that code block with the rendered diagram, and
 * renders the code block itself while the message is still streaming or when the
 * diagram cannot be rendered.
 *
 * The same module registers the full-screen viewer in `shell.overlay`, the
 * frame-wide layer the host uses for its own dialogs.
 */
import {
  Component,
  Fragment,
  createElement as h,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type {
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
  RefObject,
} from 'react'
import type { Context } from '@deepseek-ai/cordis'
// Type-only imports: they load the host's declarations (and their module
// augmentation of Context/SlotMap) without ever emitting a module request.
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-ui-theme/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {
  HocShare,
  HostObservable,
  InjectFace,
  PropsLocale,
  PropsRuntime,
  SlotMap,
} from '@deepseek-ai/dsh-client-ui-slots'
import type { ThemeSnapshot } from '@deepseek-ai/dsh-client-ui-theme/client'
// The class map of the compiled stylesheet; the build also turns this import
// into the idempotent `<style data-plugin-css>` install the loader claims.
import styles from './index.module.css'
import { EN, ZH } from './locales'
import { readPalette } from './palette'

const NAME = '@tunefun/dsh-mermaid'
const SLOT = 'conversation.chat.markdown.fence' as const
const OVERLAY = 'shell.overlay' as const
const NS = 'dsh-mermaid' as const
const KEY = 'mermaid' as const
/** Banner label; a product name, so it is not translated. */
const LABEL = 'Mermaid'
/**
 * Viewing scales relative to the fitted width: `100` is the fitted diagram,
 * larger steps zoom the vector artwork in place while the surface scrolls, and
 * smaller steps shrink it so more of a wide diagram fits on screen. The ladder
 * follows browser zoom: fine steps around 100 and coarser ones at the ends.
 */
const ZOOM_STEPS = [25, 33, 50, 67, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300] as const

/** One step's scale percentage. */
type ZoomStep = (typeof ZOOM_STEPS)[number]
/** The fitted scale: what a diagram starts at, and what "fit" returns to. */
const FIT_ZOOM: ZoomStep = 100
/** Largest overview thumbnail the viewer draws, in CSS pixels. */
const OVERVIEW_WIDTH = 160
const OVERVIEW_HEIGHT = 120
/** Thumbnail size of the viewer's overview, in CSS pixels. */
interface OverviewSize {
  readonly width: number
  readonly height: number
}
/** Translate seat of this plugin's namespace. */
type Translate = FenceLayerProps['t']
/** Scroll direction of one zoom step. */
type ZoomDirection = 1 | -1

/** The inject face this bundle hands its fence layer. */
interface ThemeInjected {
  hooks: { theme: HostObservable<ThemeSnapshot> }
}

/** The inject face this bundle hands its overlay entry. */
interface ViewerInjected {
  hooks: { viewer: HostObservable<ViewerValue | null> }
}

/**
 * Props the framework composes for the fence layer: owner values (`lang`,
 * `code`, `streaming`, `meta`), the wrapped code block, the typed `t` seat, and
 * the bound `useTheme` hook from the inject face above.
 */
type FenceLayerProps = PropsRuntime<typeof SLOT>
  & HocShare<SlotMap[typeof SLOT]>
  & PropsLocale<typeof NS>
  & InjectFace<ThemeInjected>

/** Props composed for the `shell.overlay` entry. */
type ViewerProps = PropsRuntime<typeof OVERLAY>
  & PropsLocale<typeof NS>
  & InjectFace<ViewerInjected>

/** Monotonic source of unique Mermaid render ids within this page. */
let renderSequence = 0


/** The lazy renderer chunk's exports, as the chunk module declares them. */
interface RendererChunk {
  /**
   * Render one fence to SVG markup.
   * @param request - the fence, its render id, and the palette.
   * @returns the SVG markup.
   */
  render(request: {
    id: string
    code: string
    variables: Readonly<Record<string, string | boolean>>
  }): Promise<string>
}

/** The lazy renderer chunk, once it has loaded successfully. */
let rendererRequest: Promise<RendererChunk> | undefined

/**
 * Load the Mermaid chunk at most once per page, and retry after a failed load.
 * @returns the chunk's exports.
 */
function loadRenderer(): Promise<RendererChunk> {
  if (rendererRequest === undefined) {
    rendererRequest = (require.async('./client.mermaid.js') as Promise<RendererChunk>).catch((error: unknown) => {
      rendererRequest = undefined
      throw error
    })
  }
  return rendererRequest
}

/**
 * Copy one fence body.
 * @param text - the fence source.
 * @returns whether the clipboard accepted it.
 */
async function copyText(text: string): Promise<boolean> {
  if (typeof navigator.clipboard?.writeText !== 'function') return false
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

/**
 * The diagram's drawable size in CSS pixels: its natural width and the height
 * the viewBox aspect implies.
 * @param svg - rendered SVG markup.
 * @returns the size, or null when the markup names none.
 */
function svgSize(svg: string): { width: number; height: number } | null {
  const width = intrinsicWidth(svg)
  const viewBox = /viewBox="([^"]+)"/.exec(svg)
  if (width === null || viewBox === null || viewBox[1] === undefined) return null
  const parts = viewBox[1].trim().split(/[\s,]+/).map(Number)
  const boxWidth = parts[2]
  const boxHeight = parts[3]
  if (parts.length !== 4 || boxWidth === undefined || boxHeight === undefined || !(boxWidth > 0) || !(boxHeight > 0)) return null
  return { width, height: width * (boxHeight / boxWidth) }
}

/** Largest bitmap dimension a copied image is rasterized at, in pixels. */
const COPY_IMAGE_MAX_PIXELS = 4096

/**
 * Serialize a rendered SVG to well-formed XML that opens as a file. The HTML
 * parser treats void HTML tags in foreignObject labels (a `<br>` without a
 * slash) leniently, but an XML parser — a saved .svg file, or the SVG image
 * loaded for rasterizing — does not. Round-tripping through the DOM and
 * XMLSerializer closes those tags and redeclares the namespaces.
 * @param svg - the rendered SVG markup.
 * @returns well-formed SVG markup.
 */
function standaloneSvg(svg: string): string {
  const host = document.createElement('div')
  host.innerHTML = svg
  const root = host.querySelector('svg')
  if (root === null) return svg
  return new XMLSerializer().serializeToString(root)
}

/**
 * Rasterize one SVG string to a PNG blob, at up to twice its natural size.
 * @param svg - the markup to draw.
 * @returns the PNG blob.
 */
async function svgToPng(svg: string): Promise<Blob> {
  const size = svgSize(svg)
  if (size === null) throw new Error('the diagram has no size')
  const scale = Math.min(2, COPY_IMAGE_MAX_PIXELS / Math.max(size.width, size.height))
  // A data: URL, not a blob: URL: Chromium taints a canvas that draws an SVG
  // image containing foreignObject from a blob URL; a data: URL is not tainted.
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(standaloneSvg(svg))}`
  const image = new Image()
  image.decoding = 'async'
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve()
    image.onerror = () => reject(new Error('the diagram image could not be loaded'))
    image.src = url
  })
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(size.width * scale))
  canvas.height = Math.max(1, Math.round(size.height * scale))
  const context = canvas.getContext('2d')
  if (context === null) throw new Error('the canvas is unavailable')
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob === null) reject(new Error('the diagram image could not be encoded'))
      else resolve(blob)
    }, 'image/png')
  })
}

/**
 * Put a PNG rendering of the diagram on the clipboard. The raster promise is
 * handed to ClipboardItem before the first await, so the click still counts as
 * the user gesture the async clipboard requires.
 * @param svg - the diagram markup.
 * @returns whether the clipboard accepted the image.
 */
async function copyImage(svg: string): Promise<boolean> {
  if (typeof ClipboardItem !== 'function' || typeof navigator.clipboard?.write !== 'function') return false
  try {
    const raster = svgToPng(svg)
    raster.catch(() => { /* reported through clipboard.write below */ })
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': raster })])
    return true
  } catch {
    return false
  }
}

/**
 * Clipboard feedback for one copy button: idle (`null`), `copied`, or
 * `failed`, cleared after a short moment.
 * @returns the current feedback state and a reporter to call with the result.
 */
function useCopyFeedback(): { state: CopyState; show: (ok: boolean) => void } {
  const [state, setState] = useState<CopyState>(null)
  const timer = useRef<number>(0)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const show = useCallback((ok: boolean) => {
    setState(ok ? 'copied' : 'failed')
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => { setState(null) }, ok ? 1500 : 2500)
  }, [])
  return { state, show }
}

/**
 * Hand one blob to the browser's download flow as a file.
 * @param name - the suggested file name.
 * @param blob - the content.
 */
function saveFile(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.style.display = 'none'
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => { URL.revokeObjectURL(url) }, 1000)
}

/** One entry of a banner dropdown menu. */
interface BannerMenuItem {
  /** Localized text of the entry. */
  readonly label: string
  /** Action run when the entry is chosen. */
  readonly onSelect: () => void
}

/**
 * A small dropdown menu for the diagram banners: a trigger that shows the
 * entries while open, closing on a choice, a press outside, or Escape.
 * @param props - trigger label and entries.
 * @returns the menu element.
 */
function BannerMenu({ label, items }: { label: string; items: readonly BannerMenuItem[] }): ReactNode {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLSpanElement | null>(null)

  useEffect(() => {
    if (!open) return undefined
    const onPointerDown = (event: PointerEvent): void => {
      const element = root.current
      if (element !== null && event.target instanceof Node && element.contains(event.target)) return
      setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => { document.removeEventListener('pointerdown', onPointerDown) }
  }, [open])

  return h(
    'span',
    {
      className: styles.menuWrap,
      ref: root,
      'data-menu-open': open ? 'true' : undefined,
      onKeyDown: (event: ReactKeyboardEvent<HTMLSpanElement>) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        setOpen(false)
      },
    },
    h(
      'button',
      {
        type: 'button',
        className: styles.action,
        'aria-haspopup': 'menu',
        'aria-expanded': open,
        onClick: () => { setOpen(value => !value) },
      },
      `${label} ▾`,
    ),
    open
      ? h(
        'span',
        { className: styles.menu, role: 'menu' },
        items.map(item => h(
          'button',
          {
            key: item.label,
            type: 'button',
            role: 'menuitem',
            className: styles.menuItem,
            onClick: () => { setOpen(false); item.onSelect() },
          },
          item.label,
        )),
      )
      : null,
  )
}

/**
 * Trim, unbrand, and bound one render failure so it can be shown as text.
 * @param error - whatever the render rejected with.
 * @returns the display text.
 */
function describe(error: unknown): string {
  const text = (error instanceof Error ? error.message : String(error)).trim()
  const message = text.startsWith('Error: ') ? text.slice('Error: '.length) : text
  return message.length > 2000 ? `${message.slice(0, 2000)}…` : message
}

/**
 * The diagram's natural width in CSS pixels, which is the width Mermaid itself
 * caps the SVG at. Reading it lets a scale multiply either the fitted width or
 * this natural width, whichever is smaller, so a small diagram is never blown up
 * to fill the surface and a wide one still zooms past its own size.
 * @param svg - rendered SVG markup.
 * @returns the natural width, or null when the markup names none.
 */
function intrinsicWidth(svg: string): number | null {
  const inline = /max-width:\s*([\d.]+)px/.exec(svg)
  if (inline !== null && inline[1] !== undefined) return Number(inline[1])
  const viewBox = /viewBox="([^"]+)"/.exec(svg)
  if (viewBox === null || viewBox[1] === undefined) return null
  const parts = viewBox[1].trim().split(/[\s,]+/).map(Number)
  const width = parts[2]
  return parts.length === 4 && width !== undefined && Number.isFinite(width) && width > 0 ? width : null
}

/** One finished render, remembered so revisiting a session does not redraw it. */
interface CachedSvg {
  /** The Mermaid render id the markup was produced with. */
  readonly id: string
  /** The SVG markup, ids included. */
  readonly svg: string
  /** The diagram's natural width in CSS pixels, when the markup names one. */
  readonly natural: number | null
}

/**
 * Finished SVGs by theme revision and source text. Switching sessions unmounts
 * every card and mounts it again, so without this a revisit redraws every diagram
 * from scratch. Entries are bounded in count and in characters so a long session
 * cannot keep the page's memory growing; the oldest entry goes first.
 */
const svgCache = new Map<string, CachedSvg>()
let svgCacheChars = 0
const SVG_CACHE_ENTRIES = 64
const SVG_CACHE_CHARS = 4_000_000

/**
 * Look up one remembered diagram and mark it as recently used.
 * @param key - theme revision plus source text.
 * @returns the entry, or undefined when absent.
 */
function cacheGet(key: string): CachedSvg | undefined {
  const hit = svgCache.get(key)
  if (hit === undefined) return undefined
  svgCache.delete(key)
  svgCache.set(key, hit)
  return hit
}

/**
 * Remember one finished diagram, evicting the oldest entries over the budget.
 * @param key - theme revision plus source text.
 * @param entry - the markup and its natural width.
 */
function cachePut(key: string, entry: CachedSvg): void {
  const old = svgCache.get(key)
  if (old !== undefined) {
    svgCacheChars -= old.svg.length
    svgCache.delete(key)
  }
  svgCache.set(key, entry)
  svgCacheChars += entry.svg.length
  while (svgCache.size > SVG_CACHE_ENTRIES || svgCacheChars > SVG_CACHE_CHARS) {
    const first = svgCache.keys().next()
    if (first.done === true) break
    const evicted = svgCache.get(first.value)
    svgCache.delete(first.value)
    if (evicted !== undefined) svgCacheChars -= evicted.svg.length
  }
}

/**
 * Scale variables shared by the in-card canvas and the full-screen viewer.
 * @param zoom - current scale percentage.
 * @param natural - the diagram's natural width, when known.
 * @returns the inline style carrying both custom properties.
 */
function zoomStyle(zoom: ZoomStep, natural: number | null): CSSProperties {
  const style: Record<string, string | number> = { '--dsh-mermaid-zoom': zoom / FIT_ZOOM }
  if (natural !== null) style['--dsh-mermaid-natural'] = `${natural}px`
  // Custom properties are not part of CSSProperties; the cast keeps the object
  // shape checked while React still forwards `--*` keys.
  return style as CSSProperties
}

/**
 * Expose the host theme as a render-time source, so a palette switch re-renders
 * every mounted diagram with the new colors.
 * @param ctx - the client plugin context.
 * @returns the observable theme snapshot.
 */
function createThemeSource(ctx: Context): HostObservable<ThemeSnapshot> {
  const listeners = new Set<() => void>()
  ctx.effect(
    () => ctx.on('theme/change', () => { for (const listener of [...listeners]) listener() }),
    'dsh-mermaid: theme listener',
  )
  return {
    getSnapshot: () => ctx.theme.getTheme(),
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  } satisfies HostObservable<ThemeSnapshot>
}

/** One expanded diagram: the fence that owns it and the markup it rendered. */
interface ViewerValue {
  /** Render id of the owning fence card. */
  readonly owner: string
  /** The SVG markup to show. */
  readonly svg: string
}

/**
 * The expanded diagram: `null` while closed, otherwise the owner (one fence
 * card) and the markup that fence last rendered. Keeping the owner lets a
 * palette switch refresh the open viewer instead of freezing it.
 */
let viewerValue: ViewerValue | null = null
const viewerListeners = new Set<() => void>()

/**
 * Publish one viewer value to the overlay entry.
 * @param next - the new value (or `null` to close).
 */
function setViewer(next: ViewerValue | null): void {
  viewerValue = next
  for (const listener of [...viewerListeners]) listener()
}

/**
 * Open the full-screen viewer over one fence's markup.
 * @param owner - the owning fence's render id.
 * @param svg - the markup to show.
 */
function openViewer(owner: string, svg: string): void {
  setViewer({ owner, svg })
}

/** Close the full-screen viewer. */
function closeViewer(): void {
  if (viewerValue !== null) setViewer(null)
}

/**
 * Keep an open viewer in step with its owner's re-render.
 * @param owner - the owning fence's render id.
 * @param svg - the markup that fence just rendered.
 */
function syncViewer(owner: string, svg: string): void {
  if (viewerValue === null || viewerValue.owner !== owner || viewerValue.svg === svg) return
  setViewer({ owner, svg })
}

/** Observable value of the expanded diagram, read by the overlay entry. */
const viewerSource: HostObservable<ViewerValue | null> = {
  getSnapshot: () => viewerValue,
  subscribe: (listener: () => void) => {
    viewerListeners.add(listener)
    return () => { viewerListeners.delete(listener) }
  },
}

/**
 * Fallback for a host whose renderer ignores this entry's inject face: no
 * palette-change re-render, rather than a crash. A registration's inject face is
 * stable for its lifetime, so this never changes hook order under a layer.
 */
const noThemeHook = (() => 0) as unknown as FenceLayerProps['useTheme']

/**
 * Viewing scale state shared by the in-card canvas and the full-screen viewer.
 * @returns the current scale, a step callback, and a reset.
 */
function useZoom(): { zoom: ZoomStep; step: (direction: ZoomDirection) => void; reset: () => void } {
  const [zoom, setZoom] = useState<ZoomStep>(FIT_ZOOM)
  const step = useCallback((direction: ZoomDirection) => {
    setZoom((current) => {
      const index = ZOOM_STEPS.indexOf(current) + direction
      return ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, Math.max(0, index))] ?? FIT_ZOOM
    })
  }, [])
  const reset = useCallback(() => { setZoom(FIT_ZOOM) }, [])
  return { zoom, step, reset }
}

/**
 * Zoom one scroll surface with Ctrl/Cmd + wheel. A plain wheel is left alone, so
 * the conversation still scrolls under the pointer; the listener is attached
 * natively because React's own wheel handler is passive and cannot prevent the
 * browser's page zoom.
 * @param ref - the scroll surface.
 * @param step - zoom step callback.
 * @param active - whether the surface is currently rendered.
 */
function useWheelZoom<E extends HTMLElement>(
  ref: RefObject<E | null>,
  step: (direction: ZoomDirection) => void,
  active: boolean,
): void {
  useEffect(() => {
    const element = ref.current
    if (!active || element === null) return undefined
    const onWheel = (event: WheelEvent): void => {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      step(event.deltaY < 0 ? 1 : -1)
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => { element.removeEventListener('wheel', onWheel) }
  }, [ref, step, active])
}

/**
 * Viewing scale state shared by the in-card canvas and the full-screen viewer,
 * with the scroll position centred on the same point across a scale change.
 *
 * Without that, growing the artwork pushes the previously centred content to the
 * top-left corner; here the middle stays under the reader. A reset leaves the
 * surface at its fitted size with no scroll.
 * @param ref - the scroll surface that shows the diagram.
 * @returns the current scale, a centred step, and a reset.
 */
function useCenteredZoom<E extends HTMLElement>(ref: RefObject<E | null>): {
  zoom: ZoomStep
  step: (direction: ZoomDirection) => void
  reset: () => void
} {
  const { zoom, step, reset } = useZoom()
  const pending = useRef<{ x: number; y: number } | null>(null)

  const centre = useCallback(() => {
    const element = ref.current
    if (element === null || element.scrollWidth === 0 || element.scrollHeight === 0) return
    pending.current = {
      x: (element.scrollLeft + element.clientWidth / 2) / element.scrollWidth,
      y: (element.scrollTop + element.clientHeight / 2) / element.scrollHeight,
    }
  }, [ref])

  const stepCentered = useCallback((direction: ZoomDirection) => {
    centre()
    step(direction)
  }, [centre, step])

  const resetCentered = useCallback(() => {
    pending.current = null
    reset()
  }, [reset])

  useLayoutEffect(() => {
    const point = pending.current
    const element = ref.current
    if (point === null || element === null) return
    pending.current = null
    element.scrollLeft = point.x * element.scrollWidth - element.clientWidth / 2
    element.scrollTop = point.y * element.scrollHeight - element.clientHeight / 2
  }, [zoom, ref])

  return { zoom, step: stepCentered, reset: resetCentered }
}

/**
 * The fence layer: diagrams once a fence settles, the code block before that.
 *
 * A thin safety boundary sits outside the hooks so a crash in the layer — a host
 * contract change, an unavailable service — shows its reason in the fence
 * instead of degrading to a silent plain code block.
 * @param props - the fence, the wrapped content, the locale seat, and the theme hook.
 * @returns the rendered diagram or the untouched code block.
 */
function MermaidFenceLayer(props: FenceLayerProps): ReactNode {
  return h(
    FenceSafety,
    { source: props.children ?? null, translate: props.t },
    h(MermaidFenceBody, props),
  )
}

/** Props of the safety boundary. */
interface FenceSafetyProps {
  /** The code block the fence owns, shown under a crash report. */
  readonly source: ReactNode
  /** Translate seat of this plugin's namespace. */
  readonly translate: Translate
  /** The layer body, supplied as the element's child. */
  readonly children?: ReactNode
}

/** State of the safety boundary. */
interface FenceSafetyState {
  /** The crash text, or null while the layer renders normally. */
  readonly error: string | null
}

/**
 * Render the layer, and report a crash in place instead of vanishing into the
 * slot's own fallback: the reader still gets the source, plus what went wrong.
 */
class FenceSafety extends Component<FenceSafetyProps, FenceSafetyState> {
  override state: FenceSafetyState = { error: null }

  /**
   * Turn a descendant crash into boundary state.
   * @param error - whatever the layer threw.
   * @returns the next state.
   */
  static getDerivedStateFromError(error: unknown): FenceSafetyState {
    return { error: describe(error) }
  }

  override render(): ReactNode {
    const { error } = this.state
    if (error === null) return this.props.children
    const note = h(
      'div',
      { className: styles.error, role: 'note' },
      h('p', { className: styles.errorTitle }, this.props.translate('crashed')),
      h('pre', { className: styles.errorDetail }, error),
    )
    if (this.props.source === null) return note
    return h(Fragment, null, note, this.props.source)
  }
}

/**
 * The layer body: hooks and the settled-or-streaming decision.
 * @param props - the fence, the wrapped content, the locale seat, and the theme hook.
 * @returns the diagram card or the code block.
 */
function MermaidFenceBody(props: FenceLayerProps): ReactNode {
  const { code, streaming, children, t, useTheme } = props
  const subscribeToTheme = useTheme ?? noThemeHook
  const revision = subscribeToTheme((snapshot: ThemeSnapshot) => snapshot.revision)
  const source = children ?? null
  const text = typeof code === 'string' ? code : ''
  if (streaming || text.trim() === '') return source
  return h(Diagram, { code: text, revision, translate: t, source })
}

/** What one fence's render produced, as the card holds it. */
interface RenderState {
  /** Last successful SVG markup, which stays visible across theme revisions. */
  readonly svg: string | null
  /** The diagram's natural width in CSS pixels, when the markup named one. */
  readonly natural: number | null
  /** Whether the last render failed with no SVG to show. */
  readonly failed: boolean
  /** The parser's message for that failure. */
  readonly message: string
}

/** Copy control feedback. */
type CopyState = 'copied' | 'failed' | null

/** Props of one rendered diagram card. */
interface DiagramProps {
  /** The fence body to render. */
  readonly code: string
  /** Theme revision; a change re-renders the diagram in the new palette. */
  readonly revision: number
  /** Translate seat of this plugin's namespace. */
  readonly translate: Translate
  /** The code block to show while a render fails. */
  readonly source: ReactNode
}

/**
 * One rendered diagram with its banner, copy and zoom controls, and text
 * alternative.
 * @param props - the fence body, the theme revision, the translate seat, and the
 * code block to show after a failure.
 * @returns the card, or the source with an error line.
 */
function Diagram({ code, revision, translate, source }: DiagramProps): ReactNode {
  // The last successful SVG stays mounted across theme revisions, so a palette
  // switch recolors in place instead of falling back to the source.
  const [state, setState] = useState<RenderState>({ svg: null, natural: null, failed: false, message: '' })
  const { state: copyState, show: showCopy } = useCopyFeedback()
  const canvas = useRef<HTMLDivElement | null>(null)
  const card = useRef<HTMLDivElement | null>(null)
  // Rendering is deferred until the card comes near the viewport: a switched-to
  // session can hold dozens of fences, and drawing all of them at once is what
  // keeps the transcript from appearing.
  const [near, setNear] = useState(false)
  const { zoom, step, reset } = useCenteredZoom(canvas)
  const renderId = useMemo(() => `dsh-mermaid-${++renderSequence}`, [])

  useEffect(() => {
    if (near) return undefined
    const element = card.current
    if (element === null) return undefined
    if (typeof IntersectionObserver !== 'function') {
      setNear(true)
      return undefined
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some(entry => entry.isIntersecting)) setNear(true)
    }, { rootMargin: '400px 0px' })
    observer.observe(element)
    return () => { observer.disconnect() }
  }, [near])

  useEffect(() => {
    if (!near) return undefined
    let cancelled = false
    const key = `${revision}\u0000${code}`
    const hit = cacheGet(key)
    if (hit !== undefined) {
      // The cached markup still names the id it was rendered with; rekey it to
      // this card so two copies of one diagram do not share an element id.
      const svg = hit.id === renderId ? hit.svg : hit.svg.replaceAll(hit.id, renderId)
      setState({ svg, natural: hit.natural, failed: false, message: '' })
      syncViewer(renderId, svg)
      return undefined
    }
    const palette = readPalette()
    loadRenderer()
      .then(module => module.render({ id: renderId, code, variables: palette.variables }))
      .then((svg) => {
        if (cancelled) return
        const natural = intrinsicWidth(svg)
        cachePut(key, { id: renderId, svg, natural })
        setState({ svg, natural, failed: false, message: '' })
        syncViewer(renderId, svg)
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setState(previous => previous.svg === null
          ? { svg: null, natural: null, failed: true, message: describe(error) }
          : previous)
      })
    return () => {
      cancelled = true
      // A cancelled or failed render can leave Mermaid's measuring node behind.
      document.getElementById(`d${renderId}`)?.remove()
    }
  }, [near, code, revision, renderId])

  // An expanded card cannot outlive its own fence: closing it with the row.
  useEffect(() => () => {
    if (viewerValue !== null && viewerValue.owner === renderId) closeViewer()
  }, [renderId])

  useWheelZoom(canvas, step, state.svg !== null)

  const onCopy = useCallback(() => {
    void copyText(code).then(showCopy)
  }, [code, showCopy])

  const onCopySvg = useCallback(() => {
    if (state.svg !== null) void copyText(standaloneSvg(state.svg)).then(showCopy)
  }, [state.svg, showCopy])

  const onCopyImage = useCallback(() => {
    if (state.svg !== null) void copyImage(state.svg).then(showCopy)
  }, [state.svg, showCopy])

  const onSaveSource = useCallback(() => {
    saveFile('mermaid-diagram.mmd', new Blob([code], { type: 'text/plain;charset=utf-8' }))
  }, [code])

  const onSaveSvg = useCallback(() => {
    if (state.svg !== null) {
      saveFile('mermaid-diagram.svg', new Blob([standaloneSvg(state.svg)], { type: 'image/svg+xml;charset=utf-8' }))
    }
  }, [state.svg])

  const onSavePng = useCallback(() => {
    if (state.svg !== null) {
      void svgToPng(state.svg).then(blob => { saveFile('mermaid-diagram.png', blob) }).catch(() => {})
    }
  }, [state.svg])

  const onExpand = useCallback(() => {
    if (state.svg !== null) openViewer(renderId, state.svg)
  }, [renderId, state.svg])

  if (state.failed) {
    const error = h(
      'div',
      { className: styles.error, role: 'note' },
      h('p', { className: styles.errorTitle }, translate('failed')),
      state.message === '' ? null : h('pre', { className: styles.errorDetail }, state.message),
    )
    if (source === null) return error
    // The reason reads first, then the source it refers to.
    return h(Fragment, null, error, source)
  }

  const ready = state.svg !== null
  const body = ready
    ? h('div', {
      ref: canvas,
      className: styles.canvas,
      role: 'group',
      'aria-label': translate('diagram'),
      'data-zoomed': zoom > FIT_ZOOM ? 'true' : 'false',
      style: zoomStyle(zoom, state.natural),
      dangerouslySetInnerHTML: { __html: state.svg },
    })
    : h('div', { className: `${styles.canvas} ${styles.status}` }, translate('rendering'))
  return h(
    'div',
    { className: styles.card, ref: card },
    h(
      'div',
      { className: styles.banner },
      h('span', { className: styles.label }, LABEL),
      h(
        'span',
        { className: styles.actions },
        ready ? zoomControls(translate, zoom, step, reset) : null,
        ready
          ? h('button', {
            type: 'button',
            className: `${styles.action} ${styles.actionIcon}`,
            onClick: onExpand,
            title: translate('expand'),
            'aria-label': translate('expand'),
          }, h(ExpandIcon))
          : null,
        h(
          'span',
          { className: styles.outputGroup },
          h(BannerMenu, {
            label: copyState === 'copied' ? translate('copied') : copyState === 'failed' ? translate('copyFailed') : translate('copyAs'),
            items: [
              { label: translate('copy'), onSelect: onCopy },
              ...(ready
                ? [
                  { label: translate('copySvg'), onSelect: onCopySvg },
                  { label: translate('copyImage'), onSelect: onCopyImage },
                ]
                : []),
            ],
          }),
          ready
            ? h(BannerMenu, {
              label: translate('saveAs'),
              items: [
                { label: translate('saveSource'), onSelect: onSaveSource },
                { label: translate('saveSvg'), onSelect: onSaveSvg },
                { label: translate('savePng'), onSelect: onSavePng },
              ],
            })
            : null,
        ),
      ),
    ),
    body,
    // Text alternative: the rendered SVG carries no accessible name of its own.
    h('pre', { className: styles.source }, code),
  )
}

/**
 * The full-screen toggle's icon: four corners pointing outward.
 * @returns the 14 px stroke glyph.
 */
function ExpandIcon(): ReactNode {
  return h(
    'svg',
    {
      viewBox: '0 0 24 24',
      width: 14,
      height: 14,
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.7,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      'aria-hidden': 'true',
    },
    h('path', { d: 'M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3' }),
  )
}

/**
 * The shared zoom group: step buttons and the current scale, which is itself the
 * reset button. Keeping it a fixed-width button means zooming never changes the
 * group's width, so the other banner actions do not shift.
 * @param translate - locale seat.
 * @param zoom - current scale percentage.
 * @param step - zoom step callback.
 * @param reset - back to the fitted scale.
 * @returns the group element.
 */
function zoomControls(
  translate: Translate,
  zoom: ZoomStep,
  step: (direction: ZoomDirection) => void,
  reset: () => void,
): ReactNode {
  return h(
    'span',
    { className: styles.zoom, title: translate('zoomHint') },
    h('button', {
      type: 'button',
      className: styles.action,
      onClick: () => { step(-1) },
      disabled: zoom === ZOOM_STEPS[0],
      'aria-label': translate('zoomOut'),
    }, '−'),
    h('button', {
      type: 'button',
      className: `${styles.action} ${styles.zoomLevel}`,
      onClick: reset,
      disabled: zoom === FIT_ZOOM,
      title: translate('fit'),
      'aria-label': translate('fit'),
      'aria-live': 'polite',
    }, `${zoom}%`),
    h('button', {
      type: 'button',
      className: styles.action,
      onClick: () => { step(1) },
      disabled: zoom === ZOOM_STEPS[ZOOM_STEPS.length - 1],
      'aria-label': translate('zoomIn'),
    }, '+'),
  )
}

/**
 * The `shell.overlay` entry: nothing unless one fence asked for the full-screen
 * viewer, then one dialog for that fence's markup.
 * @param props - the expanded-diagram hook and the locale seat.
 * @returns the dialog, or null while closed.
 */
function MermaidViewer({ useViewer, t }: ViewerProps): ReactNode {
  const viewer = useViewer((value: ViewerValue | null) => value)
  if (viewer === null) return null
  return h(ViewerDialog, { svg: viewer.svg, translate: t })
}

/** Props of the full-screen dialog itself. */
interface ViewerDialogProps {
  /** The markup to show. */
  readonly svg: string
  /** Translate seat of this plugin's namespace. */
  readonly translate: Translate
}

/** One drag in progress, in client coordinates plus the scroll origin. */
interface DragOrigin {
  readonly x: number
  readonly y: number
  readonly left: number
  readonly top: number
}

/**
 * The full-screen viewer: host dialog chrome, zoom controls, wheel zoom, drag to
 * pan, and Escape to close.
 * @param props - the markup to show and the translate seat.
 * @returns the overlay layer.
 */
function ViewerDialog({ svg, translate }: ViewerDialogProps): ReactNode {
  const [dragging, setDragging] = useState(false)
  const natural = useMemo(() => intrinsicWidth(svg), [svg])
  const body = useRef<HTMLDivElement | null>(null)
  const panel = useRef<HTMLDivElement | null>(null)
  const closeButton = useRef<HTMLButtonElement | null>(null)
  const drag = useRef<DragOrigin | null>(null)
  const opener = useRef<Element | null>(null)
  const { zoom, step, reset } = useCenteredZoom(body)

  const { state: copyState, show: showCopy } = useCopyFeedback()
  const onViewerCopySvg = useCallback(() => { void copyText(standaloneSvg(svg)).then(showCopy) }, [svg, showCopy])
  const onViewerCopyImage = useCallback(() => { void copyImage(svg).then(showCopy) }, [svg, showCopy])
  const onViewerSaveSvg = useCallback(() => {
    saveFile('mermaid-diagram.svg', new Blob([standaloneSvg(svg)], { type: 'image/svg+xml;charset=utf-8' }))
  }, [svg])
  const onViewerSavePng = useCallback(() => {
    void svgToPng(svg).then(blob => { saveFile('mermaid-diagram.png', blob) }).catch(() => {})
  }, [svg])

  // Overview thumbnail: shown only while the diagram overflows the viewer body.
  // Clicking or dragging it recentres the main scroll surface on that point.
  const [overview, setOverview] = useState<OverviewSize | null>(null)
  const overviewThumb = useRef<HTMLDivElement | null>(null)
  const overviewView = useRef<HTMLDivElement | null>(null)
  const overviewDragging = useRef(false)

  const measureOverview = useCallback(() => {
    const element = body.current
    if (element === null) return
    const scrollWidth = element.scrollWidth
    const scrollHeight = element.scrollHeight
    if (scrollWidth <= element.clientWidth && scrollHeight <= element.clientHeight) {
      setOverview(null)
      return
    }
    const scale = Math.min(OVERVIEW_WIDTH / scrollWidth, OVERVIEW_HEIGHT / scrollHeight)
    const width = Math.max(1, Math.round(scrollWidth * scale))
    const height = Math.max(1, Math.round(scrollHeight * scale))
    setOverview(previous => previous !== null && previous.width === width && previous.height === height ? previous : { width, height })
  }, [])

  useLayoutEffect(measureOverview, [measureOverview, zoom, svg])

  useEffect(() => {
    const element = body.current
    if (element === null || typeof ResizeObserver !== 'function') return undefined
    const observer = new ResizeObserver(measureOverview)
    observer.observe(element)
    return () => { observer.disconnect() }
  }, [measureOverview])

  const syncOverview = useCallback(() => {
    const element = body.current
    const view = overviewView.current
    if (element === null || view === null) return
    view.style.left = `${(element.scrollLeft / element.scrollWidth) * 100}%`
    view.style.top = `${(element.scrollTop / element.scrollHeight) * 100}%`
    view.style.width = `${(element.clientWidth / element.scrollWidth) * 100}%`
    view.style.height = `${(element.clientHeight / element.scrollHeight) * 100}%`
  }, [])

  useLayoutEffect(syncOverview, [syncOverview, overview, zoom])

  const centreOverview = useCallback((clientX: number, clientY: number) => {
    const element = body.current
    const thumb = overviewThumb.current
    if (element === null || thumb === null) return
    const rect = thumb.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return
    element.scrollLeft = ((clientX - rect.left) / rect.width) * element.scrollWidth - element.clientWidth / 2
    element.scrollTop = ((clientY - rect.top) / rect.height) * element.scrollHeight - element.clientHeight / 2
  }, [])

  const onOverviewDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    overviewDragging.current = true
    centreOverview(event.clientX, event.clientY)
  }, [centreOverview])

  const onOverviewMove = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (!overviewDragging.current) return
    centreOverview(event.clientX, event.clientY)
  }, [centreOverview])

  const onOverviewEnd = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (!overviewDragging.current) return
    overviewDragging.current = false
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }, [])

  useWheelZoom(body, step, true)

  useEffect(() => {
    opener.current = document.activeElement
    closeButton.current?.focus()
    return () => {
      const element = opener.current
      if (!(element instanceof HTMLElement)) return
      // Return focus for keyboard / screen-reader continuity; focusVisible:false
      // keeps the ring out of a pointer-initiated close (a later Tab shows it).
      element.focus({ preventScroll: true, focusVisible: false })
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        // An open banner menu closes itself on Escape; let its handler do that.
        if (document.querySelector('[data-menu-open="true"]') !== null) return
        event.preventDefault()
        event.stopPropagation()
        closeViewer()
        return
      }
      if (event.key === '+' || event.key === '=') {
        event.preventDefault()
        step(1)
        return
      }
      if (event.key === '-') {
        event.preventDefault()
        step(-1)
        return
      }
      if (event.key === '0') {
        event.preventDefault()
        reset()
        return
      }
      if (event.key !== 'Tab') return
      const root = panel.current
      if (root === null) return
      const focusable = [...root.querySelectorAll<HTMLButtonElement>('button:not([disabled])')]
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (first === undefined || last === undefined) return
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => { document.removeEventListener('keydown', onKeyDown, true) }
  }, [step, reset])

  // Drag to pan with a mouse; touch and trackpads keep their native scrolling.
  const onPointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== 'mouse' || event.button !== 0) return
    const element = body.current
    if (element === null) return
    drag.current = { x: event.clientX, y: event.clientY, left: element.scrollLeft, top: element.scrollTop }
    element.setPointerCapture(event.pointerId)
    setDragging(true)
  }, [])

  const onPointerMove = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const started = drag.current
    const element = body.current
    if (started === null || element === null) return
    element.scrollLeft = started.left - (event.clientX - started.x)
    element.scrollTop = started.top - (event.clientY - started.y)
  }, [])

  const endDrag = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current === null) return
    drag.current = null
    setDragging(false)
    body.current?.releasePointerCapture(event.pointerId)
  }, [])

  const stopInsidePanel = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
    event.stopPropagation()
  }, [])

  return h(
    'div',
    { className: styles.viewer, role: 'dialog', 'aria-modal': 'true', 'aria-label': translate('diagram') },
    h('div', { className: styles.viewerMask, onClick: closeViewer, 'aria-hidden': 'true' }),
    h(
      'div',
      { className: styles.viewerPanel, ref: panel, onClick: stopInsidePanel },
      h(
        'div',
        { className: `${styles.banner} ${styles.viewerHeader}` },
        h('span', { className: styles.label }, LABEL),
        h(
          'span',
          { className: styles.actions },
          zoomControls(translate, zoom, step, reset),
          h(
            'span',
            { className: styles.outputGroup },
            h(BannerMenu, {
              label: copyState === 'copied' ? translate('copied') : copyState === 'failed' ? translate('copyFailed') : translate('copyAs'),
              items: [
                { label: translate('copySvg'), onSelect: onViewerCopySvg },
                { label: translate('copyImage'), onSelect: onViewerCopyImage },
              ],
            }),
            h(BannerMenu, {
              label: translate('saveAs'),
              items: [
                { label: translate('saveSvg'), onSelect: onViewerSaveSvg },
                { label: translate('savePng'), onSelect: onViewerSavePng },
              ],
            }),
          ),
          h('button', {
            type: 'button',
            className: styles.action,
            onClick: closeViewer,
            'aria-label': translate('close'),
            ref: closeButton,
          }, '×'),
        ),
      ),
      h(
        'div',
        { className: styles.viewerStage },
        h('div', {
          ref: body,
          className: styles.viewerBody,
          'data-dragging': dragging ? 'true' : 'false',
          'data-zoomed': zoom > FIT_ZOOM ? 'true' : 'false',
          style: zoomStyle(zoom, natural),
          onPointerDown,
          onPointerMove,
          onPointerUp: endDrag,
          onPointerCancel: endDrag,
          onScroll: syncOverview,
          dangerouslySetInnerHTML: { __html: svg },
        }),
        overview === null
          ? null
          : h(
            'div',
            {
              className: styles.miniMap,
              role: 'group',
              'aria-label': translate('overview'),
              onPointerDown: onOverviewDown,
              onPointerMove: onOverviewMove,
              onPointerUp: onOverviewEnd,
              onPointerCancel: onOverviewEnd,
            },
            h(
              'div',
              { className: styles.miniMapThumb, ref: overviewThumb, style: { width: overview.width, height: overview.height } },
              h('div', { className: styles.miniMapSvg, 'aria-hidden': 'true', dangerouslySetInnerHTML: { __html: svg } }),
              h('div', { className: styles.miniMapView, ref: overviewView }),
            ),
          ),
      ),
    ),
  )
}

/** Services this bundle waits for before it applies. */
export const inject: string[] = ['slots', 'locale', 'theme']

/**
 * Register the fence layer and the full-screen viewer.
 * @param ctx - the client plugin context.
 */
export function apply(ctx: Context): void {
  const themeSource = createThemeSource(ctx)
  ctx.effect(() => ctx.locale.register(NS, { en: EN, zh: ZH }), 'dsh-mermaid: locale')
  ctx.slots.inject(SLOT, () => ctx.slots.register({
    name: SLOT,
    id: `${NAME}/fence-layer`,
    key: KEY,
    locale: NS,
    inject: () => ({ hooks: { theme: themeSource } }),
  }, MermaidFenceLayer))
  ctx.slots.inject(OVERLAY, () => ctx.slots.register({
    name: OVERLAY,
    id: `${NAME}/viewer`,
    locale: NS,
    inject: () => ({ hooks: { viewer: viewerSource } }),
  }, MermaidViewer))
}
