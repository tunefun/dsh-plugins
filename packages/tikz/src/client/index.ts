/**
 * Client half of the TikZ bundle: a `conversation.chat.markdown.fence` layer keyed `tikz`,
 * the `shell.overlay` viewer that shows one diagram full screen, and the bundle's own
 * configuration page on the Plugins page.
 *
 * The card follows the Mermaid layer's interaction model. The Host compiles the fence;
 * this module only asks the `/dsh-tikz/render/<source>` route for the SVG. Routes are
 * addressed relative to the document, never to an `http(s)` origin: Desktop loads the shell
 * from `dsh-app://app` and forwards every non-asset path to the Host, so a scheme test would
 * disable the layer exactly where it is most used.
 */
import {
  Fragment,
  createElement as h,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { ChangeEvent as ReactChangeEvent, CSSProperties, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, ReactElement, ReactNode, RefObject } from 'react'
import styles from './styles.module.css'
import type { TikzLocaleKey } from './env.d.ts'

/** Translate seat of this plugin's namespace, as the slot framework binds it. */
type Translate = (key: TikzLocaleKey) => string

/** Structured-clone view of one fence, as the Chat flow hands it to a layer. */
interface FenceProps {
  readonly lang?: string
  readonly code?: string
  readonly streaming?: boolean
  readonly meta?: string
  readonly children?: ReactNode
  readonly t?: Translate
}

/** One expanded diagram: the fence that owns it and the markup it rendered. */
interface ViewerValue {
  readonly owner: string
  readonly svg: string
}

/** Observable value of the expanded diagram, read by the overlay entry. */
interface ViewerSource {
  getSnapshot(): ViewerValue | null
  subscribe(listener: () => void): () => void
}

/** Props composed for the `shell.overlay` entry. */
interface ViewerProps {
  useViewer<T>(selector: (value: ViewerValue | null) => T): T
  readonly t?: Translate
}

/** What one fence's render produced, as the card holds it. */
type Outcome =
  | { readonly kind: 'pending' }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'error'; readonly message: string }
  | { readonly kind: 'svg'; readonly svg: string; readonly natural: number | null }
  | { readonly kind: 'pages'; readonly pages: readonly string[] }

/** Which compiler a fence layer asks for; 	ex is a name for the same LaTeX page. */
type FenceMode = 'tikz' | 'latex' | 'tex'

/** Scroll direction of one zoom step. */
type ZoomDirection = 1 | -1

/** Props of one rendered diagram card. */
interface DiagramProps {
  readonly code: string
  readonly source: ReactNode
  readonly translate?: Translate
  readonly streaming: boolean
  /** Which route compiles the fence: a TikZ drawing or a whole LaTeX document. */
  readonly mode: FenceMode
  /** Banner label of this layer. */
  readonly label: string
}

/** Props of one configuration row. */
interface FieldProps {
  readonly label: ReactNode
  readonly control: ReactNode
  readonly hint?: ReactNode
  readonly footer?: ReactNode
}

/** Props of the bundle's configuration page. */
interface ConfigPageProps {
  readonly view?: string
  readonly t?: Translate
}

/** The configuration endpoint's answer, as the form holds it. */
interface ConfigValues {
  engine: string
  texBinDir: string
  cjkPreamble: string
  localPackages: string
  timeoutMs: string
}

/** One detected local toolchain, as the Host reports it. */
interface DetectedToolchain {
  readonly xelatex: string
  readonly dvisvgm: string
}

/** One drag in progress, in client coordinates plus the scroll origin. */
interface DragOrigin {
  readonly x: number
  readonly y: number
  readonly left: number
  readonly top: number
}

/** Copy control feedback. */
type CopyState = 'copied' | 'failed' | null

/** The client context slice this bundle uses. */
interface ClientContext {
  effect(body: () => (() => void) | undefined, label: string): void
  readonly locale: {
    register(namespace: string, dictionaries: { en: Record<TikzLocaleKey, string>; zh: Record<TikzLocaleKey, string> }): () => void
  }
  readonly slots: {
    inject(owner: string, callback: () => () => void): void
    register(options: Record<string, unknown>, component: (props: never) => ReactNode): () => void
  }
}

/** Monotonic source of unique render ids within this page. */
let renderSequence = 0

/** Same-origin prefix the Host half owns, without its trailing slash. */
const ROUTE = '/dsh-tikz'
/** Banner label; a product name, so it is not translated. */
const LABEL = 'TikZ'
/** Locale namespace of this plugin's own copy. */
const NS = 'tikz'
/**
 * Viewing scales relative to the fitted width: `100` is the fitted diagram, and larger
 * steps zoom the vector artwork in place while the surface scrolls.
 */
const ZOOM_STEPS = [100, 125, 150, 200, 300]

/** English copy; the baseline locale every other dictionary falls back to. */
const EN = {
  copy: 'Copy source',
  copied: 'Copied',
  copyFailed: 'Copy failed',
  prevPage: 'Previous page',
  nextPage: 'Next page',
  render: 'Render',
  source: 'Source',
  rendering: 'Rendering diagram…',
  diagram: 'TikZ diagram',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  zoomHint: 'Ctrl + wheel to zoom',
  fit: 'Fit',
  expand: 'Full screen',
  close: 'Close',
  failed: 'This diagram could not be compiled, so its source is shown instead.',
  unavailable: 'The local renderer did not answer, so this fence stays code.',
  configUnavailable: 'The configuration endpoint did not answer.',
  configEngine: 'Rendering engine',
  engineHint: 'Automatic keeps the embedded engine and falls back to a local TeX distribution when one is installed.',
  engineAuto: 'Automatic',
  engineWasm: 'Embedded (WebAssembly)',
  engineXelatex: 'Local XeLaTeX',
  configTexBinDir: 'TeX binary directory',
  texBinDirHint: 'Searched before PATH for xelatex and dvisvgm.',
  texBinDirPlaceholder: 'Leave empty to search PATH and the usual install locations',
  configCjkPreamble: 'CJK preamble',
  cjkPreambleHint: 'LaTeX added for fences with non-ASCII text on the local engine.',
  configLocalPackages: 'Extra packages',
  localPackagesHint: 'Comma separated \\usepackage names for every local compile.',
  configTimeout: 'Compile timeout (ms)',
  timeoutHint: 'A slower compile is abandoned and its worker discarded.',
  timeoutInvalid: 'Enter a whole number of milliseconds, at least 1.',
  save: 'Save',
  saving: 'Saving…',
  saved: 'Saved. The plugin re-applies the new configuration.',
  saveFailed: 'Could not save',
  detected: 'Detected',
  notDetected: 'No local xelatex found; diagrams use the embedded engine.',
  readOnly: 'This profile cannot save configuration.',
}

/** Chinese copy. */
const ZH = {
  copy: '复制源码',
  copied: '已复制',
  copyFailed: '复制失败',
  prevPage: '上一页',
  nextPage: '下一页',
  render: '渲染',
  source: '源码',
  rendering: '正在渲染图表…',
  diagram: 'TikZ 示意图',
  zoomIn: '放大',
  zoomOut: '缩小',
  zoomHint: 'Ctrl + 滚轮缩放',
  fit: '适应',
  expand: '全屏查看',
  close: '关闭',
  failed: '此图表无法编译，已改为显示源码。',
  unavailable: '本机渲染服务没有响应，暂时按代码显示。',
  configUnavailable: '配置接口没有响应。',
  configEngine: '渲染引擎',
  engineHint: '自动：保持内置引擎；装了本地 TeX 发行版时，内置引擎编不了的图会自动改用它。',
  engineAuto: '自动',
  engineWasm: '内置（WebAssembly）',
  engineXelatex: '本地 XeLaTeX',
  configTexBinDir: 'TeX 可执行文件目录',
  texBinDirHint: '在 PATH 之前搜索 xelatex 与 dvisvgm。',
  texBinDirPlaceholder: '留空则搜索 PATH 与常见安装位置',
  configCjkPreamble: '中文前导',
  cjkPreambleHint: '含非 ASCII 文字的围栏在本地引擎编译时额外加载的 LaTeX。',
  configLocalPackages: '额外宏包',
  localPackagesHint: '每次本地编译都加载的 \\usepackage 名称，逗号分隔。',
  configTimeout: '编译超时（毫秒）',
  timeoutHint: '超时的编译会被放弃，其 worker 也会被丢弃。',
  timeoutInvalid: '请填写不小于 1 的整数毫秒值。',
  save: '保存',
  saving: '正在保存…',
  saved: '已保存，插件正在重新应用新配置。',
  saveFailed: '保存失败',
  detected: '已检测到',
  notDetected: '未检测到本地 xelatex，图形将使用内置引擎。',
  readOnly: '当前 profile 无法保存配置。',
}

/** Stylesheet of the card and its viewer, injected once by `apply`. */

/** Settled outcomes by request URL, so a remounted fence does not compile twice. */
const settled = new Map()
/** In-flight requests by URL, so identical fences share one compile. */
const running = new Map()

/**
 * Absolute URL for one route suffix, resolved against the document's own origin.
 * @param suffix - the path below the route prefix.
 * @returns the URL.
 */
function routeUrl(suffix: string): string {
  const base = typeof document === 'object' && typeof document.baseURI === 'string'
    ? document.baseURI
    : window.location.href
  return new URL(`${ROUTE}/${suffix}`, base).href
}

/**
 * Encode fence source as a URL-safe base64 path segment.
 * @param source - the fence source.
 * @returns the path segment.
 */
function encode(source: string): string {
  const bytes = new TextEncoder().encode(source)
  let binary = ''
  for (let index = 0; index < bytes.length; index += 1) binary += String.fromCharCode(bytes[index])
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/**
 * Remove anything that could execute, navigate, or fetch from inside the diagram.
 * @param svg - the SVG markup from the Host route.
 * @returns markup safe to inject.
 */
function sanitize(svg: string): string {
  return svg
    .replace(/<\?xml[\s\S]*?\?>/gi, '')
    .replace(/<!DOCTYPE[^>]*>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s(xlink:href|href)\s*=\s*("\s*(?:javascript|data|https?):[^"]*"|'\s*(?:javascript|data|https?):[^']*')/gi, '')
    .replace(/url\(\s*['"]?(?:https?:)?\/\//gi, 'url(#')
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
 * Intrinsic width of one diagram, so a small one is not blown up to the card width.
 * @param svg - the rendered SVG markup.
 * @returns the natural width in CSS pixels, or null when the markup carries none.
 */
function intrinsicWidth(svg: string): number | null {
  const width = /<svg\b[^>]*\bwidth=(?<q>["'])(?<value>[\d.]+)(?<unit>pt|px|bp)?\k<q>/i.exec(svg)
  if (width !== null && width.groups !== undefined && Number.isFinite(Number(width.groups.value))) {
    const value = Number(width.groups.value)
    // TikZ typesets in PostScript points; CSS pixels are 4/3 of one.
    return width.groups.unit === 'px' ? value : (value * 4) / 3
  }
  const viewBox = /viewBox=(?<q>["'])(?<value>[^"']+)\k<q>/.exec(svg)
  if (viewBox === null || viewBox.groups === undefined) return null
  const parts = viewBox.groups.value.trim().split(/[\s,]+/).map(Number)
  const boxed = parts[2]
  return parts.length === 4 && Number.isFinite(boxed) && boxed > 0 ? boxed : null
}

/**
 * Scale variables shared by the in-card canvas and the full-screen viewer.
 * @param zoom - current scale percentage.
 * @param natural - the diagram's natural width, when known.
 * @returns the inline style carrying both custom properties.
 */
function zoomStyle(zoom: number, natural: number | null): CSSProperties {
  const style: Record<string, string | number> = { '--dsh-tikz-zoom': zoom / ZOOM_STEPS[0] }
  if (natural !== null) style['--dsh-tikz-natural'] = `${natural}px`
  return style as CSSProperties
}

/**
 * Install the layer stylesheet as a plugin-owned style element.
 * @returns the disposer that removes it.
 */
function installStyles(): () => void {
  const element = document.createElement('style')
  element.setAttribute('data-plugin', '@local/tikz-diagrams')
  element.setAttribute('data-plugin-css', '@local/tikz-diagrams')
  element.textContent = __TIKZ_CSS__
  document.head.append(element)
  return () => {
    element.remove()
  }
}

/** One expanded diagram: the fence that owns it and the markup it rendered. */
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

/** Observable value of the expanded diagram, read by the overlay entry. */
const viewerSource = {
  getSnapshot: () => viewerValue,
  subscribe: (listener: () => void) => {
    viewerListeners.add(listener)
    return () => {
      viewerListeners.delete(listener)
    }
  },
}

/**
 * Request one diagram once and memoize the outcome.
 * @param url - the render URL.
 * @returns the settled outcome: `svg`, `error`, or `unavailable`.
 */
function load(url: string, wantsPages: boolean): Promise<Outcome> {
  const done = settled.get(url)
  if (done !== undefined) return Promise.resolve(done)
  const pending = running.get(url)
  if (pending !== undefined) return pending
  const job: Promise<Outcome> = fetch(url, { headers: { accept: 'image/svg+xml' } })
    .then(async (response): Promise<Outcome> => {
      if (response.status === 404) return { kind: 'unavailable' }
      if (!response.ok) {
        let message = `HTTP ${response.status}`
        try {
          const body = await response.json()
          if (body !== null && typeof body === 'object' && typeof body.error === 'string') message = body.error
        } catch {
          // A non-JSON failure body keeps the status line.
        }
        return { kind: 'error', message }
      }
      if (wantsPages) {
        const body = await response.json()
        const pages = Array.isArray(body?.pages)
          ? body.pages.filter((entry: unknown): entry is string => typeof entry === 'string').map(sanitize)
          : []
        if (pages.length === 0) return { kind: 'error', message: 'the page route returned no page' }
        return { kind: 'pages', pages }
      }
      const svg = sanitize(await response.text())
      return { kind: 'svg', svg, natural: intrinsicWidth(svg) }
    })
    .catch((): Outcome => ({ kind: 'unavailable' }))
    .then((result: Outcome) => {
      settled.set(url, result)
      running.delete(url)
      return result
    })
  running.set(url, job)
  return job
}

/** Viewing scale state shared by the in-card canvas and the full-screen viewer. */
function useZoom(): { zoom: number; step: (direction: ZoomDirection) => void; reset: () => void } {
  const [zoom, setZoom] = useState(ZOOM_STEPS[0])
  const step = useCallback((direction: ZoomDirection) => {
    setZoom((current) => {
      const index = ZOOM_STEPS.indexOf(current) + direction
      return ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, Math.max(0, index))] ?? ZOOM_STEPS[0]
    })
  }, [])
  const reset = useCallback(() => {
    setZoom(ZOOM_STEPS[0])
  }, [])
  return { zoom, step, reset }
}

/**
 * Zoom one scroll surface with Ctrl/Cmd + wheel, leaving a plain wheel to the page.
 * @param ref - the scroll surface.
 * @param step - zoom step callback.
 * @param active - whether the surface is currently rendered.
 */
function useWheelZoom(ref: RefObject<HTMLElement | null>, step: (direction: ZoomDirection) => void, active: boolean): void {
  useEffect(() => {
    const element = ref.current
    if (!active || element === null) return undefined
    const onWheel = (event: WheelEvent): void => {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      step(event.deltaY < 0 ? 1 : -1)
    }
    element.addEventListener('wheel', onWheel, { passive: false } as AddEventListenerOptions)
    return () => {
      element.removeEventListener('wheel', onWheel)
    }
  }, [ref, step, active])
}

/**
 * Scale state that keeps the same point centred across a step change.
 * @param ref - the scroll surface that shows the diagram.
 * @returns the current scale, a centred step, and a reset.
 */
function useCenteredZoom(ref: RefObject<HTMLDivElement | null>): { zoom: number; step: (direction: ZoomDirection) => void; reset: () => void } {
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
 * Translate one dictionary key, tolerating a missing locale seat.
 * @param translate - the locale seat from the slot props.
 * @param key - the dictionary key.
 * @returns the text.
 */
function text(translate: Translate | undefined, key: TikzLocaleKey): string {
  const value = typeof translate === 'function' ? translate(key) : undefined
  if (typeof value !== 'string' || value.length === 0 || value === key) return EN[key]
  return value
}

/**
 * The shared zoom group: step buttons, the current scale, and a reset once enlarged.
 * @param translate - locale seat.
 * @param zoom - current scale percentage.
 * @param step - zoom step callback.
 * @param reset - back to the fitted scale.
 * @returns the group element.
 */
function zoomControls(translate: Translate | undefined, zoom: number, step: (direction: ZoomDirection) => void, reset: () => void): ReactElement {
  return h(
    'span',
    { className: styles.zoom, title: text(translate, 'zoomHint') },
    h('button', {
      type: 'button',
      className: styles.action,
      onClick: () => {
        step(-1)
      },
      disabled: zoom === ZOOM_STEPS[0],
      'aria-label': text(translate, 'zoomOut'),
    }, '−'),
    h('span', { className: styles.zoomLevel, 'aria-live': 'polite' }, `${zoom}%`),
    h('button', {
      type: 'button',
      className: styles.action,
      onClick: () => {
        step(1)
      },
      disabled: zoom === ZOOM_STEPS[ZOOM_STEPS.length - 1],
      'aria-label': text(translate, 'zoomIn'),
    }, '+'),
    zoom === ZOOM_STEPS[0]
      ? null
      : h('button', {
        type: 'button',
        className: styles.action,
        onClick: reset,
        'aria-label': text(translate, 'fit'),
      }, text(translate, 'fit')),
  )
}

/**
 * One rendered diagram with its banner, copy and zoom actions, and text alternative.
 * @param props - the fence body, the code block to fall back to, the locale seat, and
 * the streaming flag.
 * @returns the card, or the source with an error card.
 */
function Diagram({ code, source, translate, streaming, mode, label }: DiagramProps): ReactElement {
  const url = useMemo(() => (code.trim() === '' ? null : routeUrl(`${mode === 'tikz' ? 'render' : 'page'}/${encode(code)}`)), [code, mode])
  const initial = url === null ? undefined : settled.get(url)
  const [state, setState] = useState<Outcome>(() => initial ?? { kind: 'pending' })
  const [copyState, setCopyState] = useState<CopyState>(null)
  const [pageIndex, setPageIndex] = useState(0)
  // A document fence starts as its source: compiling every page up front would cost
  // seconds for a document nobody asked to see. TikZ drawings render straight away.
  const [showSource, setShowSource] = useState(mode !== 'tikz')
  const copyTimer = useRef(0)
  const canvas = useRef<HTMLDivElement | null>(null)
  const { zoom, step, reset } = useCenteredZoom(canvas)
  const renderId = useMemo(() => `dsh-tikz-${++renderSequence}`, [])

  useEffect(() => {
    if (url === null || streaming || showSource) return undefined
    const done = settled.get(url)
    if (done !== undefined) {
      setState(done)
      return undefined
    }
    let cancelled = false
    setState({ kind: 'pending' })
    load(url, mode !== 'tikz').then((result) => {
      if (!cancelled) setState(result)
    })
    return () => {
      cancelled = true
    }
  }, [url, streaming, showSource])

  // An expanded card cannot outlive its own fence: closing it with the row.
  useEffect(() => () => {
    if (viewerValue !== null && viewerValue.owner === renderId) closeViewer()
  }, [renderId])

  useEffect(() => () => window.clearTimeout(copyTimer.current), [])

  const pages = state.kind === 'pages' ? state.pages : null
  const current = state.kind === 'svg' ? state.svg : pages === null ? null : (pages[pageIndex] ?? pages[0] ?? null)
  const natural = current === null ? null : intrinsicWidth(current)
  const ready = current !== null

  useWheelZoom(canvas, step, ready)

  const onCopy = useCallback(() => {
    void copyText(code).then((ok) => {
      setCopyState(ok ? 'copied' : 'failed')
      window.clearTimeout(copyTimer.current)
      copyTimer.current = window.setTimeout(() => {
        setCopyState(null)
      }, ok ? 1500 : 2500)
    })
  }, [code])

  const onExpand = useCallback(() => {
    if (current !== null) openViewer(renderId, current)
  }, [renderId, state])

  const toggle = h('button', {
    type: 'button',
    className: styles.action,
    'aria-pressed': showSource ? 'false' : 'true',
    onClick: () => setShowSource(value => !value),
  }, showSource ? text(translate, 'render') : text(translate, 'source'))

  // The source view draws its own header so Render sits on the copy button's row; the
  // fence's code block belongs to the shell, and nothing may be injected into its chrome.
  if (showSource) {
    return h(
      'div',
      { className: styles.sourceCard },
      h(
        'div',
        { className: styles.sourceHeader },
        h('span', { className: styles.sourceLabel }, label),
        h(
          'span',
          { className: styles.actions },
          toggle,
          h(
            'button',
            { type: 'button', className: styles.action, onClick: onCopy, 'aria-live': 'polite' },
            text(translate, copyState === 'copied' ? 'copied' : copyState === 'failed' ? 'copyFailed' : 'copy'),
          ),
        ),
      ),
      h('pre', { className: styles.sourceCode }, code),
    )
  }

  if (state.kind === 'error' || state.kind === 'unavailable') {
    const failed = state.kind === 'error'
    const notice = h(
      'div',
      { className: styles.error, role: 'note' },
      h('p', { className: styles.errorTitle }, text(translate, failed ? 'failed' : 'unavailable')),
      failed ? h('pre', { className: styles.errorDetail }, state.message) : null,
    )
    if (source === null) return notice
    // The reason reads first, then the source it refers to.
    return h(Fragment, null, notice, source)
  }

  const body = ready
    ? h('div', {
      ref: canvas,
      className: styles.canvas,
      role: 'group',
      'aria-label': text(translate, 'diagram'),
      'data-zoomed': zoom > ZOOM_STEPS[0] ? 'true' : 'false',
      style: zoomStyle(zoom, natural),
      dangerouslySetInnerHTML: { __html: current ?? '' },
    })
    : h('div', { className: `${styles.canvas} ${styles.status}` }, text(translate, 'rendering'))
  return h(
    'div',
    { className: styles.root },
    h(
      'div',
      { className: styles.banner },
      h('span', { className: styles.label }, label),
      h(
        'span',
        { className: styles.actions },
        pages !== null && pages.length > 1
          ? h(
            'span',
            { className: styles.zoom },
            h('button', {
              type: 'button',
              className: styles.action,
              onClick: () => setPageIndex(index => Math.max(0, index - 1)),
              disabled: pageIndex === 0,
              'aria-label': text(translate, 'prevPage'),
            }, '‹'),
            h('span', { className: styles.zoomLevel, 'aria-live': 'polite' }, `${pageIndex + 1}/${pages.length}`),
            h('button', {
              type: 'button',
              className: styles.action,
              onClick: () => setPageIndex(index => Math.min(pages.length - 1, index + 1)),
              disabled: pageIndex >= pages.length - 1,
              'aria-label': text(translate, 'nextPage'),
            }, '›'),
          )
          : null,
        toggle,
        ready ? zoomControls(translate, zoom, step, reset) : null,
        ready
          ? h('button', {
            type: 'button',
            className: styles.action,
            onClick: onExpand,
            'aria-label': text(translate, 'expand'),
          }, text(translate, 'expand'))
          : null,
        h(
          'button',
          { type: 'button', className: styles.action, onClick: onCopy, 'aria-live': 'polite' },
          text(translate, copyState === 'copied' ? 'copied' : copyState === 'failed' ? 'copyFailed' : 'copy'),
        ),
      ),
    ),
    body,
    // Text alternative: the rendered SVG carries no accessible name of its own.
    h('pre', { className: styles.source }, code),
  )
}

/**
 * The fence layer: a diagram once the fence settles, the code block before that.
 * @param props - the fence, the wrapped content, and the locale seat.
 * @returns the rendered diagram or the untouched code block.
 */
function makeFence(mode: FenceMode, label: string): (props: FenceProps) => ReactNode {
  return function Fence(props: FenceProps): ReactNode {
    const { code, streaming, children, t } = props
    const body = typeof code === 'string' ? code : ''
    if (streaming || body.trim() === '') return children ?? null
    return h(Diagram, { code: body, source: children ?? null, translate: t, streaming: Boolean(streaming), mode, label })
  }
}

/**
 * The `shell.overlay` entry: nothing unless one fence asked for the full-screen viewer.
 * @param props - the expanded-diagram hook and the locale seat.
 * @returns the dialog, or null while closed.
 */
function TikzViewer({ useViewer, t }: ViewerProps): ReactElement | null {
  const viewer = useViewer((value) => value)
  if (viewer === null || viewer === undefined) return null
  return h(ViewerDialog, { svg: viewer.svg, translate: t })
}

/**
 * The full-screen viewer: zoom controls, wheel zoom, drag to pan, and Escape to close.
 * @param props - the markup to show and the translate seat.
 * @returns the overlay layer.
 */
function ViewerDialog({ svg, translate }: { readonly svg: string; readonly translate?: Translate }): ReactElement {
  const [dragging, setDragging] = useState(false)
  const natural = useMemo(() => intrinsicWidth(svg), [svg])
  const body = useRef<HTMLDivElement | null>(null)
  const panel = useRef<HTMLDivElement | null>(null)
  const closeButton = useRef<HTMLButtonElement | null>(null)
  const drag = useRef<DragOrigin | null>(null)
  const opener = useRef<HTMLElement | null>(null)
  const { zoom, step, reset } = useCenteredZoom(body)

  useWheelZoom(body, step, true)

  useEffect(() => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeButton.current?.focus()
    return () => {
      const element = opener.current
      if (element instanceof HTMLElement) element.focus()
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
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
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
    }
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
    { className: styles.viewer, role: 'dialog', 'aria-modal': 'true', 'aria-label': text(translate, 'diagram') },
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
          h('button', {
            type: 'button',
            className: styles.action,
            onClick: closeViewer,
            'aria-label': text(translate, 'close'),
            ref: closeButton,
          }, '×'),
        ),
      ),
      h('div', {
        ref: body,
        className: styles.viewerBody,
        'data-dragging': dragging ? 'true' : 'false',
        'data-zoomed': zoom > ZOOM_STEPS[0] ? 'true' : 'false',
        style: zoomStyle(zoom, natural),
        onPointerDown,
        onPointerMove,
        onPointerUp: endDrag,
        onPointerCancel: endDrag,
        dangerouslySetInnerHTML: { __html: svg },
      }),
    ),
  )
}

/** Route of the configuration endpoint the Plugins page reads and writes. */
const CONFIG_ROUTE = '/dsh-tikz-config'

/**
 * Absolute URL for the configuration endpoint, resolved against the document origin.
 * @returns the URL.
 */
function configUrl(): string {
  const base = typeof document === 'object' && typeof document.baseURI === 'string'
    ? document.baseURI
    : window.location.href
  return new URL(CONFIG_ROUTE, base).href
}

/**
 * One labelled row of the configuration page, matching the shipped settings form.
 * @param props - the label, the control, an optional hint under it, and optional extra
 * content after the hint.
 * @returns the row.
 */
function Field({ label, control, hint, footer }: FieldProps): ReactElement {
  return h(
    'div',
    { className: styles.field },
    h('span', { className: styles.fieldLabel }, label),
    control,
    hint === undefined ? null : h('p', { className: styles.hint }, hint),
    footer === undefined ? null : footer,
  )
}

/**
 * The bundle's configuration page on the Plugins page.
 *
 * `plugins.bundle.config` renders it between the bundle's description and its rows, so a
 * change is reachable from the page the user already opens for this plugin. Saving goes
 * through the Host's own route, which validates the complete candidate and writes the
 * profile patch.
 * @param props - the `page` view marker and the locale seat.
 * @returns the form, or null for the summary view.
 */
function ConfigPage({ view, t }: ConfigPageProps): ReactElement | null {
  const [phase, setPhase] = useState('loading')
  const [values, setValues] = useState<ConfigValues | null>(null)
  const [local, setLocal] = useState<DetectedToolchain | null>(null)
  const [writable, setWritable] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    if (view !== 'page') return undefined
    let live = true
    fetch(configUrl(), { headers: { accept: 'application/json' } })
      .then(response => response.json())
      .then((body) => {
        if (!live) return
        setValues({
          engine: body.values.engine,
          texBinDir: body.values.texBinDir,
          cjkPreamble: body.values.cjkPreamble,
          localPackages: body.values.localPackages,
          timeoutMs: String(body.values.timeoutMs),
        })
        setLocal(body.local ?? null)
        setWritable(body.writable === true)
        setPhase('ready')
      })
      .catch(() => {
        if (live) {
          setError(text(t, 'configUnavailable'))
          setPhase('error')
        }
      })
    return () => {
      live = false
    }
  }, [view])

  if (view !== 'page') return null

  const timeout = values === null ? 20000 : Number(values.timeoutMs)
  const timeoutInvalid = !(Number.isInteger(timeout) && timeout >= 1)
  const busy = phase === 'loading' || phase === 'saving'

  const update = (key: keyof ConfigValues, value: string): void => {
    setValues(current => (current === null ? current : { ...current, [key]: value }))
    setSaved(false)
  }

  const save = () => {
    if (values === null || timeoutInvalid) return
    setPhase('saving')
    setError('')
    setSaved(false)
    fetch(configUrl(), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        engine: values.engine,
        texBinDir: values.texBinDir,
        cjkPreamble: values.cjkPreamble,
        localPackages: values.localPackages,
        timeoutMs: timeout,
      }),
    })
      .then(async (response) => {
        const body = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`)
        setSaved(true)
        setPhase('ready')
        // The row restarts to apply the change; re-read what the new instance resolved.
        window.setTimeout(() => {
          fetch(configUrl(), { headers: { accept: 'application/json' } })
            .then(refresh => refresh.json())
            .then((next) => {
              setLocal(next.local ?? null)
              setWritable(next.writable === true)
            })
            .catch(() => {})
        }, 1200)
      })
      .catch((failure) => {
        setError(failure instanceof Error ? failure.message : String(failure))
        setPhase('ready')
      })
  }

  const detection = local === null
    ? text(t, 'notDetected')
    : `${text(t, 'detected')}: ${local.xelatex}`

  return h(
    'div',
    { className: styles.form },
    h(Field, {
      label: text(t, 'configEngine'),
      control: h(
        'select',
        {
          className: styles.control,
          value: values?.engine ?? 'auto',
          disabled: busy,
          onChange: (event: ReactChangeEvent<HTMLSelectElement>) => update('engine', event.target.value),
        },
        h('option', { value: 'auto' }, text(t, 'engineAuto')),
        h('option', { value: 'wasm' }, text(t, 'engineWasm')),
        h('option', { value: 'xelatex' }, text(t, 'engineXelatex')),
      ),
      hint: text(t, 'engineHint'),
      footer: h('p', { className: styles.hint }, detection),
    }),
    h(Field, {
      label: text(t, 'configTexBinDir'),
      control: h('input', {
        type: 'text',
        className: styles.control,
        value: values?.texBinDir ?? '',
        disabled: busy,
        placeholder: text(t, 'texBinDirPlaceholder'),
        onChange: (event: ReactChangeEvent<HTMLInputElement>) => update('texBinDir', event.target.value),
      }),
      hint: text(t, 'texBinDirHint'),
    }),
    h(Field, {
      label: text(t, 'configCjkPreamble'),
      control: h('input', {
        type: 'text',
        className: styles.control,
        value: values?.cjkPreamble ?? '',
        disabled: busy,
        onChange: (event: ReactChangeEvent<HTMLInputElement>) => update('cjkPreamble', event.target.value),
      }),
      hint: text(t, 'cjkPreambleHint'),
    }),
    h(Field, {
      label: text(t, 'configLocalPackages'),
      control: h('input', {
        type: 'text',
        className: styles.control,
        value: values?.localPackages ?? '',
        disabled: busy,
        placeholder: 'pgfplots, circuitikz',
        onChange: (event: ReactChangeEvent<HTMLInputElement>) => update('localPackages', event.target.value),
      }),
      hint: text(t, 'localPackagesHint'),
    }),
    h(Field, {
      label: text(t, 'configTimeout'),
      control: h('input', {
        type: 'number',
        min: 1,
        className: styles.control,
        'data-invalid': timeoutInvalid ? 'true' : 'false',
        value: values?.timeoutMs ?? '',
        disabled: busy,
        onChange: (event: ReactChangeEvent<HTMLInputElement>) => update('timeoutMs', event.target.value),
      }),
      hint: text(t, 'timeoutHint'),
      footer: timeoutInvalid ? h('p', { className: styles.invalid }, text(t, 'timeoutInvalid')) : null,
    }),
    h(
      'div',
      { className: styles.actionsRow },
      h('button', {
        type: 'button',
        className: styles.button,
        onClick: save,
        disabled: busy || !writable || timeoutInvalid,
      }, phase === 'saving' ? text(t, 'saving') : text(t, 'save')),
      saved ? h('span', { className: styles.hint }, text(t, 'saved')) : null,
      error === ''
        ? null
        : h('span', { className: styles.invalid }, `${text(t, 'saveFailed')}: ${error}`),
      writable ? null : h('span', { className: styles.hint }, text(t, 'readOnly')),
    ),
  )
}


/** Services this bundle waits for before it applies. */
export const inject: string[] = ['slots', 'locale']

/**
 * Register the fence layer, the full-screen viewer, and the bundle's configuration page.
 * The fence layer comes first: a locale or stylesheet problem must not hide diagrams.
 * @param ctx - the client plugin context.
 */
export function apply(ctx: ClientContext): void {
    for (const [mode, label] of [['tikz', 'TikZ'], ['latex', 'LaTeX'], ['tex', 'LaTeX']] as const) {
      ctx.slots.inject('conversation.chat.markdown.fence', () =>
        ctx.slots.register(
          {
            name: 'conversation.chat.markdown.fence',
            key: mode,
            id: `@local/tikz-diagrams/fence/${mode}`,
            locale: NS,
          },
          makeFence(mode, label),
        ),
      )
    }
    ctx.slots.inject('shell.overlay', () =>
      ctx.slots.register(
        {
          name: 'shell.overlay',
          id: '@local/tikz-diagrams/viewer',
          locale: NS,
          inject: () => ({ hooks: { viewer: viewerSource } }),
        },
        TikzViewer,
      ),
    )
    // The bundle's own configuration rides on its Plugins page, keyed by package name.
    ctx.slots.inject('plugins.bundle.config', () =>
      ctx.slots.register(
        { name: 'plugins.bundle.config', key: '@local/tikz-diagrams', locale: NS },
        ConfigPage,
      ),
    )
    ctx.effect(() => {
      ctx.locale.register(NS, { en: EN, zh: ZH })
      return undefined
    }, 'tikz-diagrams: locale')
    ctx.effect(installStyles, 'tikz-diagrams: styles')
    // The Computer Modern faces the embedded engine's SVG references by family name.
    ctx.effect(() => {
      const link = document.createElement('link')
      link.rel = 'stylesheet'
      link.href = routeUrl('fonts.css')
      link.dataset.dshPlugin = 'tikz-diagrams'
      document.head.appendChild(link)
      return () => {
        link.remove()
      }
    }, 'tikz-diagrams: fonts')
}
