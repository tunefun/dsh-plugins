/**
 * Client half of the Mermaid bundle: a fence layer for the Chat Markdown flow.
 *
 * `ChatView` sends every fence that names a language to
 * `conversation.chat.markdown.fence` keyed by the lowercased language, with the
 * plain code block as its content. A layer registered under the `mermaid` key
 * that omits `children` replaces that code block with the rendered diagram, and
 * renders the code block itself while the message is still streaming or when
 * the diagram cannot be rendered.
 *
 * The same module registers the full-screen viewer in `shell.overlay`, the
 * frame-wide layer the host uses for its own dialogs.
 */
const React = require('react')
const { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } = React
const { STYLES } = require('./styles.cjs')
const { EN, ZH } = require('./locales.cjs')
const { readPalette } = require('./palette.cjs')

const NAME = '@local/dsh-mermaid'
const SLOT = 'conversation.chat.markdown.fence'
const OVERLAY = 'shell.overlay'
const NS = 'dsh-mermaid'
const KEY = 'mermaid'
/** Banner label; a product name, so it is not translated. */
const LABEL = 'Mermaid'
/**
 * Viewing scales relative to the fitted width: `100` is the fitted diagram, and
 * larger steps zoom the vector artwork in place while the surface scrolls.
 */
const ZOOM_STEPS = [100, 125, 150, 200, 300]

/** Monotonic source of unique Mermaid render ids within this page. */
let renderSequence = 0

/** The lazy renderer chunk, once it has loaded successfully. */
let rendererRequest

/** Load the Mermaid chunk at most once per page, and retry after a failed load. */
function loadRenderer() {
  if (rendererRequest === undefined) {
    rendererRequest = require.async('./client.mermaid.js').catch((error) => {
      rendererRequest = undefined
      throw error
    })
  }
  return rendererRequest
}

/** Copy one fence body; resolves to whether the clipboard accepted it. */
async function copyText(text) {
  if (navigator.clipboard === undefined) return false
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

/** Trim, unbrand, and bound one render failure so it can be shown as text. */
function describe(error) {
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
function intrinsicWidth(svg) {
  const inline = /max-width:\s*([\d.]+)px/.exec(svg)
  if (inline !== null) return Number(inline[1])
  const viewBox = /viewBox="([^"]+)"/.exec(svg)
  if (viewBox === null) return null
  const parts = viewBox[1].trim().split(/[\s,]+/).map(Number)
  return parts.length === 4 && Number.isFinite(parts[2]) && parts[2] > 0 ? parts[2] : null
}

/** Scale variables shared by the in-card canvas and the full-screen viewer. */
function zoomStyle(zoom, natural) {
  const style = { '--dsh-mermaid-zoom': zoom / ZOOM_STEPS[0] }
  if (natural !== null) style['--dsh-mermaid-natural'] = `${natural}px`
  return style
}

/** Install the layer stylesheet as a plugin-owned style element. */
function installStyles() {
  const element = document.createElement('style')
  element.setAttribute('data-plugin', NAME)
  element.setAttribute('data-plugin-css', NAME)
  element.textContent = STYLES
  document.head.append(element)
  return () => { element.remove() }
}

/**
 * Expose the host theme as a render-time source, so a palette switch re-renders
 * every mounted diagram with the new colors.
 * @param ctx - the client plugin context.
 */
function createThemeSource(ctx) {
  const listeners = new Set()
  ctx.effect(
    () => ctx.on('theme/change', () => { for (const listener of [...listeners]) listener() }),
    'dsh-mermaid: theme listener',
  )
  return {
    getSnapshot: () => ctx.theme.getTheme(),
    subscribe: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}

/**
 * The expanded diagram: `null` while closed, otherwise the owner (one fence
 * card) and the markup that fence last rendered. Keeping the owner lets a
 * palette switch refresh the open viewer instead of freezing it.
 */
let viewerValue = null
const viewerListeners = new Set()

/** Publish one viewer value to the overlay entry. */
function setViewer(next) {
  viewerValue = next
  for (const listener of [...viewerListeners]) listener()
}

/** Open the full-screen viewer over one fence's markup. */
function openViewer(owner, svg) {
  setViewer({ owner, svg })
}

/** Close the full-screen viewer. */
function closeViewer() {
  if (viewerValue !== null) setViewer(null)
}

/** Keep an open viewer in step with its owner's re-render. */
function syncViewer(owner, svg) {
  if (viewerValue === null || viewerValue.owner !== owner || viewerValue.svg === svg) return
  setViewer({ owner, svg })
}

/** Observable value of the expanded diagram, read by the overlay entry. */
const viewerSource = {
  getSnapshot: () => viewerValue,
  subscribe: (listener) => {
    viewerListeners.add(listener)
    return () => { viewerListeners.delete(listener) }
  },
}

/**
 * Identity hook used when a registration renders without the theme source. A
 * registration's inject face is stable for its lifetime, so this never changes
 * hook order under a mounted layer.
 */
const noThemeChange = () => 0

/** Viewing scale state shared by the in-card canvas and the full-screen viewer. */
function useZoom() {
  const [zoom, setZoom] = useState(ZOOM_STEPS[0])
  const step = useCallback((direction) => {
    setZoom((current) => {
      const index = ZOOM_STEPS.indexOf(current) + direction
      return ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, Math.max(0, index))]
    })
  }, [])
  const reset = useCallback(() => { setZoom(ZOOM_STEPS[0]) }, [])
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
    return () => { element.removeEventListener('wheel', onWheel) }
  }, [ref, step, active])
}

/**
 * Viewing scale state shared by the in-card canvas and the full-screen viewer,
 * with the scroll position centred on the same point across a scale change.
 *
 * Without that, growing the artwork pushes the previously centred content to the
 * top-left corner; here the middle stays under the reader. A plain resent leaves
 * the surface at its fitted size with no scroll.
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
 * The fence layer: diagrams once a fence settles, the code block before that.
 * @param props - the fence (`lang`, `code`, `streaming`, `meta`), the wrapped
 * content, the locale seat, and the theme hook from this registration's inject.
 */
function MermaidFenceLayer(props) {
  const { code, streaming, children, t, useTheme } = props
  const subscribeToTheme = typeof useTheme === 'function' ? useTheme : noThemeChange
  const revision = subscribeToTheme(snapshot => snapshot.revision)
  const source = children === undefined ? null : children
  const text = typeof code === 'string' ? code : ''
  if (streaming || text.trim() === '') return source
  return React.createElement(Diagram, {
    code: text,
    revision,
    translate: typeof t === 'function' ? t : (key) => key,
    source,
  })
}

/**
 * One rendered diagram with its banner, copy and zoom controls, and text
 * alternative.
 * @param props - the fence body, the theme revision, the translate seat, and the
 * code block to show after a failure.
 */
function Diagram({ code, revision, translate, source }) {
  // The last successful SVG stays mounted across theme revisions, so a palette
  // switch recolors in place instead of falling back to the source.
  const [state, setState] = useState({ svg: null, natural: null, failed: false, message: '' })
  const [copyState, setCopyState] = useState(null)
  const copyTimer = useRef(0)
  const canvas = useRef(null)
  const { zoom, step, reset } = useCenteredZoom(canvas)
  const renderId = useMemo(() => `dsh-mermaid-${++renderSequence}`, [])

  useEffect(() => {
    let cancelled = false
    const palette = readPalette()
    loadRenderer()
      .then(module => module.render({ id: renderId, code, variables: palette.variables }))
      .then((svg) => {
        if (cancelled) return
        setState({ svg, natural: intrinsicWidth(svg), failed: false, message: '' })
        syncViewer(renderId, svg)
      })
      .catch((error) => {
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
  }, [code, revision, renderId])

  // An expanded card cannot outlive its own fence: closing it with the row.
  useEffect(() => () => {
    if (viewerValue !== null && viewerValue.owner === renderId) closeViewer()
  }, [renderId])

  useEffect(() => () => window.clearTimeout(copyTimer.current), [])

  useWheelZoom(canvas, step, state.svg !== null)

  const onCopy = useCallback(() => {
    void copyText(code).then((ok) => {
      setCopyState(ok ? 'copied' : 'failed')
      window.clearTimeout(copyTimer.current)
      copyTimer.current = window.setTimeout(() => { setCopyState(null) }, ok ? 1500 : 2500)
    })
  }, [code])

  const onExpand = useCallback(() => {
    openViewer(renderId, state.svg)
  }, [renderId, state.svg])

  if (state.failed) {
    const error = React.createElement(
      'div',
      { className: 'dsh-mermaid__error', role: 'note' },
      React.createElement('p', { className: 'dsh-mermaid__error-title' }, translate('failed')),
      state.message === ''
        ? null
        : React.createElement('pre', { className: 'dsh-mermaid__error-detail' }, state.message),
    )
    if (source === null) return error
    // The reason reads first, then the source it refers to.
    return React.createElement(React.Fragment, null, error, source)
  }

  const ready = state.svg !== null
  const body = ready
    ? React.createElement('div', {
      ref: canvas,
      className: 'dsh-mermaid__canvas',
      role: 'group',
      'aria-label': translate('diagram'),
      'data-zoomed': zoom > ZOOM_STEPS[0] ? 'true' : 'false',
      style: zoomStyle(zoom, state.natural),
      dangerouslySetInnerHTML: { __html: state.svg },
    })
    : React.createElement('div', { className: 'dsh-mermaid__canvas dsh-mermaid__status' }, translate('rendering'))
  return React.createElement(
    'div',
    { className: 'dsh-mermaid' },
    React.createElement(
      'div',
      { className: 'dsh-mermaid__banner' },
      React.createElement('span', { className: 'dsh-mermaid__label' }, LABEL),
      React.createElement(
        'span',
        { className: 'dsh-mermaid__actions' },
        ready ? zoomControls(translate, zoom, step, reset) : null,
        ready
          ? React.createElement('button', {
            type: 'button',
            className: 'dsh-mermaid__action',
            onClick: onExpand,
            'aria-label': translate('expand'),
          }, translate('expand'))
          : null,
        React.createElement(
          'button',
          {
            type: 'button',
            className: 'dsh-mermaid__action',
            onClick: onCopy,
            'aria-live': 'polite',
          },
          translate(copyState === 'copied' ? 'copied' : copyState === 'failed' ? 'copyFailed' : 'copy'),
        ),
      ),
    ),
    body,
    // Text alternative: the rendered SVG carries no accessible name of its own.
    React.createElement('pre', { className: 'dsh-mermaid__source' }, code),
  )
}

/**
 * The shared zoom group: step buttons, the current scale, and a reset once the
 * diagram is enlarged.
 * @param translate - locale seat.
 * @param zoom - current scale percentage.
 * @param step - zoom step callback.
 * @param reset - back to the fitted scale.
 * @returns the group element.
 */
function zoomControls(translate, zoom, step, reset) {
  return React.createElement(
    'span',
    { className: 'dsh-mermaid__zoom', title: translate('zoomHint') },
    React.createElement('button', {
      type: 'button',
      className: 'dsh-mermaid__action',
      onClick: () => { step(-1) },
      disabled: zoom === ZOOM_STEPS[0],
      'aria-label': translate('zoomOut'),
    }, '−'),
    React.createElement('span', { className: 'dsh-mermaid__zoom-level', 'aria-live': 'polite' }, `${zoom}%`),
    React.createElement('button', {
      type: 'button',
      className: 'dsh-mermaid__action',
      onClick: () => { step(1) },
      disabled: zoom === ZOOM_STEPS[ZOOM_STEPS.length - 1],
      'aria-label': translate('zoomIn'),
    }, '+'),
    zoom === ZOOM_STEPS[0]
      ? null
      : React.createElement('button', {
        type: 'button',
        className: 'dsh-mermaid__action',
        onClick: reset,
        'aria-label': translate('fit'),
      }, translate('fit')),
  )
}

/**
 * The `shell.overlay` entry: nothing unless one fence asked for the full-screen
 * viewer, then one dialog for that fence's markup.
 * @param props - the expanded-diagram hook and the locale seat.
 */
function MermaidViewer({ useViewer, t }) {
  const viewer = useViewer(value => value)
  if (viewer === null) return null
  return React.createElement(ViewerDialog, {
    svg: viewer.svg,
    translate: typeof t === 'function' ? t : (key) => key,
  })
}

/**
 * The full-screen viewer: host dialog chrome, zoom controls, wheel zoom, drag to
 * pan, and Escape to close.
 * @param props - the markup to show and the translate seat.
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
      if (focusable.length === 0) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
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
    body.current?.releasePointerCapture?.(event.pointerId)
  }, [])

  return React.createElement(
    'div',
    { className: 'dsh-mermaid__viewer', role: 'dialog', 'aria-modal': 'true', 'aria-label': translate('diagram') },
    React.createElement('div', {
      className: 'dsh-mermaid__viewer-mask',
      onClick: closeViewer,
      'aria-hidden': 'true',
    }),
    React.createElement(
      'div',
      { className: 'dsh-mermaid__viewer-panel', ref: panel, onClick: (event) => { event.stopPropagation() } },
      React.createElement(
        'div',
        { className: 'dsh-mermaid__banner dsh-mermaid__viewer-header' },
        React.createElement('span', { className: 'dsh-mermaid__label' }, LABEL),
        React.createElement(
          'span',
          { className: 'dsh-mermaid__actions' },
          zoomControls(translate, zoom, step, reset),
          React.createElement('button', {
            type: 'button',
            className: 'dsh-mermaid__action',
            onClick: closeViewer,
            'aria-label': translate('close'),
            ref: closeButton,
          }, '×'),
        ),
      ),
      React.createElement('div', {
        ref: body,
        className: 'dsh-mermaid__viewer-body',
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

exports.inject = ['slots', 'locale', 'theme']

exports.apply = function apply(ctx) {
  const themeSource = createThemeSource(ctx)
  ctx.effect(() => ctx.locale.register(NS, { en: EN, zh: ZH }), 'dsh-mermaid: locale')
  ctx.effect(installStyles, 'dsh-mermaid: styles')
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
