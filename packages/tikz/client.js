/**
 * Client half of the TikZ bundle: a `conversation.chat.markdown.fence` layer keyed `tikz`,
 * plus the `shell.overlay` entry that shows one diagram full screen.
 *
 * The card follows the Mermaid layer's interaction model: a banner with the diagram label,
 * zoom steps, a full-screen action, and a copy action; an inline SVG canvas that zooms with
 * Ctrl+wheel; and the fence source kept behind the card as its text alternative.
 *
 * The Host compiles the fence; this module only asks the `/dsh-tikz/render/<source>` route
 * for the SVG. Routes are addressed relative to the document, never to an `http(s)` origin:
 * Desktop loads the shell from `dsh-app://app` and forwards every non-asset path to the
 * Host, so a scheme test would disable the layer exactly where it is most used.
 */
window.__ModuleLoader__.load({
  id: '@local/tikz-diagrams',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const Fragment = React.Fragment
    const { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } = React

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
    const STYLES = `
.dsh-tikz {
  position: relative;
  background: var(--dsw-alias-markdown-code-block);
  border-radius: var(--dsw-radius-lg);
  color: var(--dsw-alias-label-primary);
}
.dsh-tikz__banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 9px 14px;
  background: var(--dsw-alias-markdown-code-block-banner);
  border-top-left-radius: var(--dsw-radius-lg);
  border-top-right-radius: var(--dsw-radius-lg);
  font: 11px/18px var(--dsw-font-family);
  color: var(--dsw-alias-label-secondary);
}
.dsh-tikz__label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-tikz__actions {
  display: flex;
  align-items: center;
  gap: 6px;
}
.dsh-tikz__zoom {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}
.dsh-tikz__zoom-level {
  min-width: 36px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.dsh-tikz__action {
  flex: none;
  margin: 0;
  padding: 2px 6px;
  border: 0;
  border-radius: var(--dsw-radius-xs);
  background: none;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.dsh-tikz__action:hover {
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-layer-1);
}
.dsh-tikz__action:disabled {
  opacity: 0.4;
  cursor: default;
}
.dsh-tikz__action:disabled:hover {
  color: inherit;
  background: none;
}
.dsh-tikz__action:focus-visible {
  outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: 1px;
}
.dsh-tikz__canvas {
  display: flex;
  padding: 16px;
  overflow-x: auto;
  border-bottom-left-radius: var(--dsw-radius-lg);
  border-bottom-right-radius: var(--dsw-radius-lg);
}
.dsh-tikz__canvas > svg,
.dsh-tikz__viewer-body > svg {
  display: block;
  flex: none;
  /* Auto margins centre the artwork while it fits and collapse to zero once it
     overflows, so both scroll directions stay reachable and nothing jumps. */
  margin: auto;
  max-width: none !important;
  height: auto;
}
/* The card keeps a small diagram at its natural size instead of blowing it up to
   the message width; the viewer is there to use the space, bounded so a two-node
   diagram cannot fill a wide screen. */
.dsh-tikz__canvas > svg {
  width: min(
    calc(100% * var(--dsh-tikz-zoom, 1)),
    calc(var(--dsh-tikz-natural, 100%) * var(--dsh-tikz-zoom, 1))
  );
}
.dsh-tikz__viewer-body > svg {
  width: min(
    calc(100% * var(--dsh-tikz-zoom, 1)),
    calc(var(--dsh-tikz-natural, 100%) * 3 * var(--dsh-tikz-zoom, 1))
  );
}
/* A zoomed diagram scrolls both ways inside a bounded card. */
.dsh-tikz__canvas[data-zoomed='true'] {
  max-height: 70vh;
  overflow: auto;
}
.dsh-tikz__status {
  font: 11px/18px var(--dsw-font-family);
  color: var(--dsw-alias-label-secondary);
}
.dsh-tikz__note {
  padding: 9px 14px;
  font: 11px/18px var(--dsw-font-family);
  color: var(--dsw-alias-label-secondary);
}
.dsh-tikz__source {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: pre;
  border: 0;
}
.dsh-tikz__error {
  margin: 0 0 8px;
  padding: 10px 14px;
  background: var(--dsw-alias-markdown-code-block);
  border-radius: var(--dsw-radius-lg);
  color: var(--dsw-alias-state-error-primary);
  font: 11px/18px var(--dsw-font-family);
}
.dsh-tikz__error-title {
  margin: 0;
  font: inherit;
}
.dsh-tikz__error-detail {
  margin: 6px 0 0;
  max-height: 200px;
  overflow: auto;
  color: var(--dsw-alias-label-secondary);
  font: var(--dsw-font-markdown-code-block);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.dsh-tikz__viewer {
  pointer-events: auto;
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: max(24px, var(--dsh-frame-overlay-top, 24px)) 24px;
}
.dsh-tikz__viewer-mask {
  position: absolute;
  inset: var(--dsh-frame-chrome-top, 0px) 0 0;
  background: var(--dsw-alias-bg-mask-1);
  backdrop-filter: var(--dsw-mask-blur);
}
.dsh-tikz__viewer-panel {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  overflow: hidden;
  border-radius: var(--dsw-radius-panel);
  background: var(--dsw-alias-bg-layer-2);
  box-shadow: var(--dsw-elevation-prominent);
}
/* The panel clips to its own radius, so its banner strip carries none. */
.dsh-tikz__viewer-header {
  border-radius: 0;
}
.dsh-tikz__viewer-body {
  flex: 1;
  min-height: 0;
  display: flex;
  padding: 16px;
  overflow: auto;
  background: var(--dsw-alias-markdown-code-block);
  cursor: grab;
}
.dsh-tikz__viewer-body[data-dragging='true'] {
  cursor: grabbing;
}
/* The configuration page copies the shipped settings form: one field per row, a hairline
   between rows, a 13px label above its control, and the hint under it in tertiary ink. */
.dsh-tikz-form {
  display: flex;
  flex-direction: column;
}
.dsh-tikz-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px 0;
}
.dsh-tikz-field + .dsh-tikz-field {
  border-top: 0.5px solid var(--dsw-alias-border-l2);
}
.dsh-tikz-field-label {
  font-size: 13px;
  font-weight: 500;
  line-height: 1.5;
  color: var(--dsw-alias-label-primary);
}
.dsh-tikz-control {
  box-sizing: border-box;
  width: 100%;
  max-width: 520px;
  height: 34px;
  padding: 0 12px;
  border: 0.5px solid var(--dsw-alias-border-l4);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-3);
  font: inherit;
  font-size: 13px;
  line-height: 1.5;
  color: var(--dsw-alias-label-primary);
}
.dsh-tikz-control:focus-visible {
  outline: none;
  border-color: var(--dsw-alias-state-business-primary);
}
.dsh-tikz-control:disabled {
  color: var(--dsw-alias-label-tertiary);
  cursor: default;
}
.dsh-tikz-control[data-invalid='true'] {
  border-color: var(--dsw-alias-state-error-primary);
}
.dsh-tikz-hint {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-label-tertiary);
}
.dsh-tikz-invalid {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-state-error-primary);
}
.dsh-tikz-actions {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  padding-top: 4px;
}
.dsh-tikz-button {
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 4px 12px;
  border: none;
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-state-business-primary);
  color: var(--dsw-alias-label-on-color);
  font-size: 14px;
  line-height: 22px;
  cursor: pointer;
}
.dsh-tikz-button:disabled {
  cursor: not-allowed;
  opacity: 0.4;
}
.dsh-tikz-button:focus-visible {
  outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: 1px;
}
`

    /** Settled outcomes by request URL, so a remounted fence does not compile twice. */
    const settled = new Map()
    /** In-flight requests by URL, so identical fences share one compile. */
    const running = new Map()

    /**
     * Absolute URL for one route suffix, resolved against the document's own origin.
     * @param suffix - the path below the route prefix.
     * @returns the URL.
     */
    function routeUrl(suffix) {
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
    function encode(source) {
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
    function sanitize(svg) {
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
    async function copyText(text) {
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
    function intrinsicWidth(svg) {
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
    function zoomStyle(zoom, natural) {
      const style = { '--dsh-tikz-zoom': zoom / ZOOM_STEPS[0] }
      if (natural !== null) style['--dsh-tikz-natural'] = `${natural}px`
      return style
    }

    /**
     * Install the layer stylesheet as a plugin-owned style element.
     * @returns the disposer that removes it.
     */
    function installStyles() {
      const element = document.createElement('style')
      element.setAttribute('data-plugin', '@local/tikz-diagrams')
      element.setAttribute('data-plugin-css', '@local/tikz-diagrams')
      element.textContent = STYLES
      document.head.append(element)
      return () => {
        element.remove()
      }
    }

    /** One expanded diagram: the fence that owns it and the markup it rendered. */
    let viewerValue = null
    const viewerListeners = new Set()

    /**
     * Publish one viewer value to the overlay entry.
     * @param next - the new value (or `null` to close).
     */
    function setViewer(next) {
      viewerValue = next
      for (const listener of [...viewerListeners]) listener()
    }

    /**
     * Open the full-screen viewer over one fence's markup.
     * @param owner - the owning fence's render id.
     * @param svg - the markup to show.
     */
    function openViewer(owner, svg) {
      setViewer({ owner, svg })
    }

    /** Close the full-screen viewer. */
    function closeViewer() {
      if (viewerValue !== null) setViewer(null)
    }

    /** Observable value of the expanded diagram, read by the overlay entry. */
    const viewerSource = {
      getSnapshot: () => viewerValue,
      subscribe: (listener) => {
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
    function load(url) {
      const done = settled.get(url)
      if (done !== undefined) return Promise.resolve(done)
      const pending = running.get(url)
      if (pending !== undefined) return pending
      const job = fetch(url, { headers: { accept: 'image/svg+xml' } })
        .then(async (response) => {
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
          const svg = sanitize(await response.text())
          return { kind: 'svg', svg, natural: intrinsicWidth(svg) }
        })
        .catch(() => ({ kind: 'unavailable' }))
        .then((result) => {
          settled.set(url, result)
          running.delete(url)
          return result
        })
      running.set(url, job)
      return job
    }

    /** Viewing scale state shared by the in-card canvas and the full-screen viewer. */
    function useZoom() {
      const [zoom, setZoom] = useState(ZOOM_STEPS[0])
      const step = useCallback((direction) => {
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
    function useWheelZoom(ref, step, active) {
      useEffect(() => {
        const element = ref.current
        if (!active || element === null) return undefined
        const onWheel = (event) => {
          if (!event.ctrlKey && !event.metaKey) return
          event.preventDefault()
          step(event.deltaY < 0 ? 1 : -1)
        }
        element.addEventListener('wheel', onWheel, { passive: false })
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
    function useCenteredZoom(ref) {
      const { zoom, step, reset } = useZoom()
      const pending = useRef(null)

      const centre = useCallback(() => {
        const element = ref.current
        if (element === null || element.scrollWidth === 0 || element.scrollHeight === 0) return
        pending.current = {
          x: (element.scrollLeft + element.clientWidth / 2) / element.scrollWidth,
          y: (element.scrollTop + element.clientHeight / 2) / element.scrollHeight,
        }
      }, [ref])

      const stepCentered = useCallback((direction) => {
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
    function text(translate, key) {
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
    function zoomControls(translate, zoom, step, reset) {
      return h(
        'span',
        { className: 'dsh-tikz__zoom', title: text(translate, 'zoomHint') },
        h('button', {
          type: 'button',
          className: 'dsh-tikz__action',
          onClick: () => {
            step(-1)
          },
          disabled: zoom === ZOOM_STEPS[0],
          'aria-label': text(translate, 'zoomOut'),
        }, '−'),
        h('span', { className: 'dsh-tikz__zoom-level', 'aria-live': 'polite' }, `${zoom}%`),
        h('button', {
          type: 'button',
          className: 'dsh-tikz__action',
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
            className: 'dsh-tikz__action',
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
    function Diagram({ code, source, translate, streaming }) {
      const url = useMemo(() => (code.trim() === '' ? null : routeUrl(`render/${encode(code)}`)), [code])
      const initial = url === null ? undefined : settled.get(url)
      const [state, setState] = useState(() => initial ?? { kind: 'pending' })
      const [copyState, setCopyState] = useState(null)
      const copyTimer = useRef(0)
      const canvas = useRef(null)
      const { zoom, step, reset } = useCenteredZoom(canvas)
      const renderId = useMemo(() => `dsh-tikz-${++renderSequence}`, [])

      useEffect(() => {
        if (url === null || streaming) return undefined
        const done = settled.get(url)
        if (done !== undefined) {
          setState(done)
          return undefined
        }
        let cancelled = false
        setState({ kind: 'pending' })
        load(url).then((result) => {
          if (!cancelled) setState(result)
        })
        return () => {
          cancelled = true
        }
      }, [url, streaming])

      // An expanded card cannot outlive its own fence: closing it with the row.
      useEffect(() => () => {
        if (viewerValue !== null && viewerValue.owner === renderId) closeViewer()
      }, [renderId])

      useEffect(() => () => window.clearTimeout(copyTimer.current), [])

      useWheelZoom(canvas, step, state.kind === 'svg')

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
        if (state.kind === 'svg') openViewer(renderId, state.svg)
      }, [renderId, state])

      if (state.kind === 'error' || state.kind === 'unavailable') {
        const failed = state.kind === 'error'
        const notice = h(
          'div',
          { className: 'dsh-tikz__error', role: 'note' },
          h('p', { className: 'dsh-tikz__error-title' }, text(translate, failed ? 'failed' : 'unavailable')),
          failed ? h('pre', { className: 'dsh-tikz__error-detail' }, state.message) : null,
        )
        if (source === null) return notice
        // The reason reads first, then the source it refers to.
        return h(Fragment, null, notice, source)
      }

      const ready = state.kind === 'svg'
      const body = ready
        ? h('div', {
          ref: canvas,
          className: 'dsh-tikz__canvas',
          role: 'group',
          'aria-label': text(translate, 'diagram'),
          'data-zoomed': zoom > ZOOM_STEPS[0] ? 'true' : 'false',
          style: zoomStyle(zoom, state.natural ?? null),
          dangerouslySetInnerHTML: { __html: state.svg },
        })
        : h('div', { className: 'dsh-tikz__canvas dsh-tikz__status' }, text(translate, 'rendering'))
      return h(
        'div',
        { className: 'dsh-tikz' },
        h(
          'div',
          { className: 'dsh-tikz__banner' },
          h('span', { className: 'dsh-tikz__label' }, LABEL),
          h(
            'span',
            { className: 'dsh-tikz__actions' },
            ready ? zoomControls(translate, zoom, step, reset) : null,
            ready
              ? h('button', {
                type: 'button',
                className: 'dsh-tikz__action',
                onClick: onExpand,
                'aria-label': text(translate, 'expand'),
              }, text(translate, 'expand'))
              : null,
            h(
              'button',
              { type: 'button', className: 'dsh-tikz__action', onClick: onCopy, 'aria-live': 'polite' },
              text(translate, copyState === 'copied' ? 'copied' : copyState === 'failed' ? 'copyFailed' : 'copy'),
            ),
          ),
        ),
        body,
        // Text alternative: the rendered SVG carries no accessible name of its own.
        h('pre', { className: 'dsh-tikz__source' }, code),
      )
    }

    /**
     * The fence layer: a diagram once the fence settles, the code block before that.
     * @param props - the fence, the wrapped content, and the locale seat.
     * @returns the rendered diagram or the untouched code block.
     */
    function TikzFence(props) {
      const { code, streaming, children, t } = props
      const body = typeof code === 'string' ? code : ''
      if (streaming || body.trim() === '') return children ?? null
      return h(Diagram, { code: body, source: children ?? null, translate: t, streaming })
    }

    /**
     * The `shell.overlay` entry: nothing unless one fence asked for the full-screen viewer.
     * @param props - the expanded-diagram hook and the locale seat.
     * @returns the dialog, or null while closed.
     */
    function TikzViewer({ useViewer, t }) {
      const viewer = useViewer((value) => value)
      if (viewer === null || viewer === undefined) return null
      return h(ViewerDialog, { svg: viewer.svg, translate: t })
    }

    /**
     * The full-screen viewer: zoom controls, wheel zoom, drag to pan, and Escape to close.
     * @param props - the markup to show and the translate seat.
     * @returns the overlay layer.
     */
    function ViewerDialog({ svg, translate }) {
      const [dragging, setDragging] = useState(false)
      const natural = useMemo(() => intrinsicWidth(svg), [svg])
      const body = useRef(null)
      const panel = useRef(null)
      const closeButton = useRef(null)
      const drag = useRef(null)
      const opener = useRef(null)
      const { zoom, step, reset } = useCenteredZoom(body)

      useWheelZoom(body, step, true)

      useEffect(() => {
        opener.current = document.activeElement
        closeButton.current?.focus()
        return () => {
          const element = opener.current
          if (element instanceof HTMLElement) element.focus()
        }
      }, [])

      useEffect(() => {
        const onKeyDown = (event) => {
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
          const focusable = [...root.querySelectorAll('button:not([disabled])')]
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
      const onPointerDown = useCallback((event) => {
        if (event.pointerType !== 'mouse' || event.button !== 0) return
        const element = body.current
        if (element === null) return
        drag.current = { x: event.clientX, y: event.clientY, left: element.scrollLeft, top: element.scrollTop }
        element.setPointerCapture(event.pointerId)
        setDragging(true)
      }, [])

      const onPointerMove = useCallback((event) => {
        const started = drag.current
        const element = body.current
        if (started === null || element === null) return
        element.scrollLeft = started.left - (event.clientX - started.x)
        element.scrollTop = started.top - (event.clientY - started.y)
      }, [])

      const endDrag = useCallback((event) => {
        if (drag.current === null) return
        drag.current = null
        setDragging(false)
        body.current?.releasePointerCapture(event.pointerId)
      }, [])

      const stopInsidePanel = useCallback((event) => {
        event.stopPropagation()
      }, [])

      return h(
        'div',
        { className: 'dsh-tikz__viewer', role: 'dialog', 'aria-modal': 'true', 'aria-label': text(translate, 'diagram') },
        h('div', { className: 'dsh-tikz__viewer-mask', onClick: closeViewer, 'aria-hidden': 'true' }),
        h(
          'div',
          { className: 'dsh-tikz__viewer-panel', ref: panel, onClick: stopInsidePanel },
          h(
            'div',
            { className: 'dsh-tikz__banner dsh-tikz__viewer-header' },
            h('span', { className: 'dsh-tikz__label' }, LABEL),
            h(
              'span',
              { className: 'dsh-tikz__actions' },
              zoomControls(translate, zoom, step, reset),
              h('button', {
                type: 'button',
                className: 'dsh-tikz__action',
                onClick: closeViewer,
                'aria-label': text(translate, 'close'),
                ref: closeButton,
              }, '×'),
            ),
          ),
          h('div', {
            ref: body,
            className: 'dsh-tikz__viewer-body',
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
    function configUrl() {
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
    function Field({ label, control, hint, footer }) {
      return h(
        'div',
        { className: 'dsh-tikz-field' },
        h('span', { className: 'dsh-tikz-field-label' }, label),
        control,
        hint === undefined ? null : h('p', { className: 'dsh-tikz-hint' }, hint),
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
    function ConfigPage({ view, t }) {
      const [phase, setPhase] = useState('loading')
      const [values, setValues] = useState(null)
      const [local, setLocal] = useState(null)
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

      const update = (key, value) => {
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
        { className: 'dsh-tikz-form' },
        h(Field, {
          label: text(t, 'configEngine'),
          control: h(
            'select',
            {
              className: 'dsh-tikz-control',
              value: values?.engine ?? 'auto',
              disabled: busy,
              onChange: event => update('engine', event.target.value),
            },
            h('option', { value: 'auto' }, text(t, 'engineAuto')),
            h('option', { value: 'wasm' }, text(t, 'engineWasm')),
            h('option', { value: 'xelatex' }, text(t, 'engineXelatex')),
          ),
          hint: text(t, 'engineHint'),
          footer: h('p', { className: 'dsh-tikz-hint' }, detection),
        }),
        h(Field, {
          label: text(t, 'configTexBinDir'),
          control: h('input', {
            type: 'text',
            className: 'dsh-tikz-control',
            value: values?.texBinDir ?? '',
            disabled: busy,
            placeholder: text(t, 'texBinDirPlaceholder'),
            onChange: event => update('texBinDir', event.target.value),
          }),
          hint: text(t, 'texBinDirHint'),
        }),
        h(Field, {
          label: text(t, 'configCjkPreamble'),
          control: h('input', {
            type: 'text',
            className: 'dsh-tikz-control',
            value: values?.cjkPreamble ?? '',
            disabled: busy,
            onChange: event => update('cjkPreamble', event.target.value),
          }),
          hint: text(t, 'cjkPreambleHint'),
        }),
        h(Field, {
          label: text(t, 'configLocalPackages'),
          control: h('input', {
            type: 'text',
            className: 'dsh-tikz-control',
            value: values?.localPackages ?? '',
            disabled: busy,
            placeholder: 'pgfplots, circuitikz',
            onChange: event => update('localPackages', event.target.value),
          }),
          hint: text(t, 'localPackagesHint'),
        }),
        h(Field, {
          label: text(t, 'configTimeout'),
          control: h('input', {
            type: 'number',
            min: 1,
            className: 'dsh-tikz-control',
            'data-invalid': timeoutInvalid ? 'true' : 'false',
            value: values?.timeoutMs ?? '',
            disabled: busy,
            onChange: event => update('timeoutMs', event.target.value),
          }),
          hint: text(t, 'timeoutHint'),
          footer: timeoutInvalid ? h('p', { className: 'dsh-tikz-invalid' }, text(t, 'timeoutInvalid')) : null,
        }),
        h(
          'div',
          { className: 'dsh-tikz-actions' },
          h('button', {
            type: 'button',
            className: 'dsh-tikz-button',
            onClick: save,
            disabled: busy || !writable || timeoutInvalid,
          }, phase === 'saving' ? text(t, 'saving') : text(t, 'save')),
          saved ? h('span', { className: 'dsh-tikz-hint' }, text(t, 'saved')) : null,
          error === ''
            ? null
            : h('span', { className: 'dsh-tikz-invalid' }, `${text(t, 'saveFailed')}: ${error}`),
          writable ? null : h('span', { className: 'dsh-tikz-hint' }, text(t, 'readOnly')),
        ),
      )
    }


    return {
      // The fence layer comes first: a locale or stylesheet problem must not hide diagrams.
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.slots.inject('conversation.chat.markdown.fence', () =>
          ctx.slots.register(
            {
              name: 'conversation.chat.markdown.fence',
              key: 'tikz',
              id: '@local/tikz-diagrams/fence/tikz',
              locale: NS,
            },
            TikzFence,
          ),
        )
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
      },
    }
  },
})
