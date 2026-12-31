import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'

const noop = () => {}
let entry,
  dispose,
  sessionId,
  variant = 'main',
  contentWidth = 1000,
  chat,
  row,
  visible
const bar = {
  mounted: { getSnapshot: () => sessionId, subscribe: noop },
}

let hooks = [],
  cursor = 0,
  pending = [],
  dirty = false
function effect(setup, deps) {
  const i = cursor++,
    old = hooks[i]
  if (deps && old?.deps?.length === deps.length && deps.every((v, j) => Object.is(v, old.deps[j]))) return
  pending.push(() => {
    old?.cleanup?.()
    hooks[i] = { deps, cleanup: setup() }
  })
}
const React = {
  Fragment: Symbol('Fragment'),
  createElement: (type, props, ...children) => ({ type, props, children }),
  useRef: (initial) => (hooks[cursor++] ??= { current: initial }),
  useState(initial) {
    const i = cursor++
    const hook = (hooks[i] ??= { value: typeof initial === 'function' ? initial() : initial })
    return [
      hook.value,
      (next) => {
        const value = typeof next === 'function' ? next(hook.value) : next
        if (Object.is(value, hook.value)) return
        hook.value = value
        dirty = true
      },
    ]
  },
  useEffect: effect,
  useLayoutEffect: effect,
}
function unmount() {
  for (const hook of hooks) hook.cleanup?.()
  hooks = []
  dirty = false
}
const frames = new Map(),
  events = new Map(),
  observers = new Set()
let frameId = 0,
  scans = 0,
  extractions = 0,
  highlights = 0
const sessionValues = new Map(),
  localValues = new Map()
let fullscreen = false,
  panelOpen = true
const bounds = (width, top = 0) => ({ left: 0, top, right: width, bottom: top + 600, width, height: 600 })
const content = {
  nodeType: 1,
  dataset: { conversationVariant: variant },
  style: {
    values: new Map(),
    setProperty(name, value) {
      this.values.set(name, value)
    },
    getPropertyValue(name) {
      return this.values.get(name) ?? ''
    },
    removeProperty(name) {
      this.values.delete(name)
    },
  },
  getBoundingClientRect: () => bounds(contentWidth),
}
const panel = {
  getAttribute(name) {
    return name === 'data-sidebar-right-panel' ? (fullscreen ? 'fullscreen' : 'push') : null
  },
  hasAttribute(name) {
    return name === 'data-sidebar-right-open' ? panelOpen : false
  },
}
const marker = { closest: () => root }
const root = {
  nodeType: 1,
  isConnected: true,
  style: { marginRight: '' },
  get clientWidth() {
    return contentWidth - parseFloat(this.style.marginRight || '0')
  },
  clientLeft: 0,
  scrollTop: 0,
  clientHeight: 600,
  get scrollHeight() {
    return 600
  },
  closest(selector) {
    if (selector.includes('data-conversation-content')) return content
    if (selector.includes('data-sidebar-right-panel')) {
      return variant === 'embedded' ? panel : null
    }
    return null
  },
  contains: (el) => el === marker || el === row,
  querySelector: () => null,
  querySelectorAll: () => (row ? [row] : []),
  getBoundingClientRect: () => {
    const width = contentWidth - parseFloat(root.style.marginRight || '0')
    return { ...bounds(width), right: width }
  },
  scrollTo({ top }) {
    root.scrollTop = top
  },
  addEventListener(name, fn) {
    let set = events.get(name)
    if (!set) events.set(name, (set = new Set()))
    set.add(fn)
  },
  removeEventListener(name, fn) {
    const set = events.get(name)
    if (!set) return
    set.delete(fn)
    if (!set.size) events.delete(name)
  },
}
function fireRoot(name, event) {
  for (const fn of [...(events.get(name) ?? [])]) fn(event)
}
function createRow(key, count = 3) {
  const headings = Array.from({ length: count }, (_, i) => ({
    nodeType: 1,
    textContent: `Heading ${i}`,
    tagName: 'H2',
    parentElement: row,
    get isConnected() {
      return row.isConnected
    },
    matches: (selector) => selector.includes('h2'),
    closest: (selector) => row.closest(selector),
    getClientRects: () => [1],
    getBoundingClientRect() {
      highlights++
      return bounds(500, i * 150)
    },
  }))
  const next = {
    nodeType: 1,
    dataset: { chatNodeKey: key, chatFlowKind: 'assistant-step' },
    parentElement: root,
    headings,
    get isConnected() {
      return row === next
    },
    matches: (selector) => selector.includes('data-chat-flow-kind'),
    closest(selector) {
      return selector.includes('data-chat-flow-kind') ? next : null
    },
    contains: (el) => el === next || headings.includes(el),
    querySelectorAll(selector) {
      if (!selector.includes('h1')) return []
      extractions++
      return headings
    },
    getBoundingClientRect: () => bounds(500),
  }
  return next
}
class Observer {
  targets = new Set()
  constructor(callback) {
    this.callback = callback
  }
  observe(target) {
    observers.add(this)
    this.targets.add(target)
  }
  unobserve(target) {
    this.targets.delete(target)
  }
  disconnect() {
    this.targets.clear()
    observers.delete(this)
  }
}
class MutationObserver extends Observer {}
class ResizeObserver extends Observer {}
class IntersectionObserver extends Observer {
  seen = new Map()
  unobserve(target) {
    super.unobserve(target)
    this.seen.delete(target)
  }
  sample() {
    const entries = []
    for (const target of this.targets) {
      const isIntersecting = target === visible
      if (this.seen.get(target) === isIntersecting) continue
      this.seen.set(target, isIntersecting)
      entries.push({ target, isIntersecting, intersectionRatio: +isIntersecting })
    }
    if (entries.length) this.callback(entries, this)
  }
}
function mutate(target) {
  for (const observer of [...observers]) {
    if (observer instanceof MutationObserver && observer.targets.has(target)) observer.callback([], observer)
  }
}
const windowEvents = new Map(),
  documentEvents = new Map()
const browser = {
  __ModuleLoader__: {
    load(module) {
      entry = module
    },
  },
  MutationObserver,
  IntersectionObserver,
  ResizeObserver,
  requestAnimationFrame(fn) {
    frames.set(++frameId, fn)
    return frameId
  },
  cancelAnimationFrame(id) {
    frames.delete(id)
  },
  sessionStorage: {
    getItem: (key) => sessionValues.get(key) ?? null,
    setItem: (key, value) => sessionValues.set(key, String(value)),
    removeItem: (key) => sessionValues.delete(key),
  },
  localStorage: {
    getItem: (key) => localValues.get(key) ?? null,
    setItem: (key, value) => localValues.set(key, String(value)),
    removeItem: (key) => localValues.delete(key),
  },
  getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
  addEventListener(name, fn) {
    windowEvents.set(name, fn)
  },
  removeEventListener(name, fn) {
    if (windowEvents.get(name) === fn) windowEvents.delete(name)
  },
}
const document = {
  defaultView: browser,
  addEventListener(name, fn) {
    documentEvents.set(name, fn)
  },
  removeEventListener(name, fn) {
    if (documentEvents.get(name) === fn) documentEvents.delete(name)
  },
}
root.ownerDocument = document
const source = await readFile(new URL('./lib/client.js', import.meta.url), 'utf8')
runInNewContext(source, { ...browser, window: browser, URL }, { filename: 'lib/client.js' })
assert.equal(entry.id, '@tunefun/dsh-markdown-toc')
let externalReact = false,
  externalReactDom = false
const plugin = entry.factory((name) => {
  if (name === 'react') {
    externalReact = true
    return React
  }
  assert.equal(name, 'react-dom')
  externalReactDom = true
  return {
    createPortal: (children, container, key) => ({
      type: 'Portal',
      props: { key, container },
      children: [children],
    }),
  }
})
assert.ok(externalReact && externalReactDom)
const slots = new Map()
plugin.apply({
  sidebarRight: bar,
  locale: { register: () => noop, bind: () => (key) => key },
  slots: {
    inject: (_, register) => register(),
    register({ name }, component) {
      slots.set(name, component)
      return () => slots.delete(name)
    },
  },
  effect(fn) {
    dispose = fn()
  },
})
const Reader = slots.get('conversation.composer.dock')
assert.equal(typeof Reader, 'function')
function render() {
  cursor = 0
  dirty = false
  const tree = Reader({
    sessionId,
    useChat: (select) => select(chat),
    useDocumentPortal: () => 'Portal',
    t: (key) => key,
  })
  tree.children[0].props.ref.current = marker
  for (const commit of pending.splice(0)) commit()
  return tree.children[1]
}
function renderStandalone(type, props) {
  const outer = { hooks, cursor, pending, dirty }
  hooks = []
  cursor = 0
  pending = []
  dirty = false
  const tree = type(props)
  const el = { hidden: false, style: {} }
  el.querySelector = () => null
  el.getBoundingClientRect = () => {
    const left = parseFloat(el.style.left) || 0,
      top = parseFloat(el.style.top) || 0
    const width = parseFloat(el.style.width) || 0,
      height = parseFloat(el.style.height) || 0
    return { left, top, width, height, right: left + width, bottom: top + height }
  }
  const attach = (node) => {
    if (!node || typeof node !== 'object') return
    if (node.props?.ref && typeof node.props.ref === 'object') node.props.ref.current = el
    for (const child of node.children ?? []) attach(child)
  }
  attach(tree)
  for (const commit of pending.splice(0)) commit()
  const own = hooks
  return {
    tree,
    el,
    unmount() {
      for (const hook of own) hook.cleanup?.()
      hooks = outer.hooks
      cursor = outer.cursor
      pending = outer.pending
      dirty = outer.dirty
    },
  }
}
function flush() {
  for (let i = 0; i < 15; i++) {
    if (dirty) render()
    for (const observer of observers) if (observer instanceof IntersectionObserver) observer.sample()
    if (!frames.size && !dirty) return
    for (const [id, fn] of [...frames]) {
      frames.delete(id)
      fn()
    }
  }
  assert.fail('render loop did not settle')
}
function mount(id, nextVariant = variant, width = nextVariant === 'main' ? 1000 : 600) {
  unmount()
  sessionId = id
  variant = nextVariant
  contentWidth = width
  content.dataset.conversationVariant = variant
  chat = { nodes: new Map(), timeline: { turnOrder: [], turns: new Map() } }
  row = undefined
  visible = undefined
  panelOpen = true
  delete content.dataset.tocDockActive
  content.style.values.clear()
  root.scrollTop = 0
  root.style.marginRight = ''
}
function setTurn(turn, status, seq = turn * 10, reason = 'completed') {
  const { turnOrder, turns } = chat.timeline
  if (!turns.has(turn)) turnOrder.push(turn)
  const end = status === 'closed' ? { data: { reason: { kind: reason } } } : undefined
  const data = new Map()
  if (end) data.set('turn-tail', { closing: { finalNode: { seq } } })
  turns.set(turn, { turn, status, end, data })
}
function node(turn, seq, status, length = 1100) {
  return {
    kind: 'assistant-step',
    data: {
      turn,
      status,
      finalNode: status === 'running' ? undefined : { seq },
      blocks: [{ kind: 'text', text: 'x'.repeat(length) }],
    },
  }
}
function history(id, nextVariant = variant, width) {
  mount(id, nextVariant, width)
  setTurn(1, 'closed', 10)
  const key = 'step-10'
  chat.nodes.set(key, node(1, 10, 'settled'))
  row = createRow(key)
  visible = row
  render()
  flush()
  return render()
}
const mainModeKey = '@tunefun/dsh-markdown-toc:mode:main'
const sideModeKey = '@tunefun/dsh-markdown-toc:mode:side'
const pinnedKey = '@tunefun/dsh-markdown-toc:pinned'
const mainDockSizeKey = '@tunefun/dsh-markdown-toc:size:dock:main'
const mainFloatingSizeKey = '@tunefun/dsh-markdown-toc:size:floating:main'

// Main defaults to the in-conversation docked column.
let view = history('main-A')
assert.equal(view.type, 'Portal')
assert.equal(typeof view.children[0].props.reopen, 'function', 'closed reply offers manual open')
view.children[0].props.reopen()
flush()
view = render()
assert.equal(view.children[0].props.layer, 'main')
assert.equal(typeof view.children[0].props.onFloat, 'function')
const dockedProps = view.children[0].props
const docked = renderStandalone(view.children[0].type, dockedProps)
assert.equal(docked.tree.type, 'aside')
const dockToolbar = docked.tree.children.find((child) => child.props?.className === 'toc-tools')
assert.ok(!docked.tree.children.some((child) => child.type === 'header'), 'docked outline has no title bar')
assert.ok(
  dockToolbar?.children.some((child) => child.props?.['aria-label'] === 'float'),
  'docked outline keeps its actions in the hover toolbar',
)
assert.equal(
  root.style.marginRight,
  '332px',
  'dock reserves width inside the conversation and pushes the body left',
)
assert.equal(content.dataset.tocDockActive, '', 'dock marks the conversation for width-handle alignment')
assert.equal(
  content.style.getPropertyValue('--toc-dock-shift'),
  '166px',
  'dock shifts the native width handles by half the reserved width',
)
assert.equal(docked.el.style.width, '320px')
assert.equal(docked.el.style.left, '676px', 'dock leaves a right edge gap matching its top and bottom')
assert.equal(docked.el.style.zIndex, '15')
const dockHandle = docked.tree.children.find((child) => child.props?.className === 'toc-dock-resize')
assert.ok(dockHandle, 'docked outline exposes a width handle')
dockHandle.props.onPointerDown({
  button: 0,
  clientX: 680,
  clientY: 120,
  preventDefault() {},
})
windowEvents.get('pointermove')({ clientX: 580, clientY: 120 })
assert.equal(docked.el.style.width, '420px', 'docked outline width follows the left-edge handle')
assert.equal(root.style.marginRight, '432px', 'resizing the dock also moves the conversation body')
assert.equal(content.style.getPropertyValue('--toc-dock-shift'), '216px')
assert.equal(docked.el.style.left, '576px')
windowEvents.get('pointerup')({})
assert.equal(localValues.get(mainDockSizeKey), '420')
docked.unmount()
assert.equal(root.style.marginRight, '', 'leaving docked mode restores the conversation margin')
assert.equal(
  content.dataset.tocDockActive,
  undefined,
  'leaving docked mode removes the width-handle alignment',
)
assert.equal(content.style.getPropertyValue('--toc-dock-shift'), '')

// Docked -> floating remembers the mode. Floating remains draggable and pinned by default.
render().children[0].props.onFloat()
flush()
assert.equal(localValues.get(mainModeKey), 'floating')
view = render()
assert.equal(view.children[0].props.open, true)
assert.equal(view.children[0].props.layer, 'main')
assert.equal(view.children[0].props.pinned, true)
assert.equal(view.children[0].props.dockLabel, 'dock')
assert.equal(view.children[0].props.dockTitle, 'dockTitle')
const floatingProps = view.children[0].props
let floating = renderStandalone(view.children[0].type, floatingProps)
const dragHandle = floating.tree.children.find((child) => child.props?.className === 'toc-side-drag')
const floatingToolbar = floating.tree.children.find((child) => child.props?.className === 'toc-tools')
assert.ok(
  !floating.tree.children.some((child) => child.type === 'header'),
  'floating outline has no title bar',
)
assert.ok(dragHandle && floatingToolbar, 'floating outline exposes a drag handle and hover toolbar')
const pinButton = floatingToolbar.children.find((child) => child.props?.['aria-label'] === 'pin')
assert.ok(pinButton)
assert.equal(pinButton.props['aria-label'], 'pin')
assert.equal(pinButton.props['aria-pressed'], true)
const startX = 300,
  startY = 50
assert.equal(floating.el.style.left, '708px', 'floating outline starts near the right edge')
dragHandle.props.onPointerDown({
  button: 0,
  clientX: startX,
  clientY: startY,
  target: { closest: () => null },
  preventDefault() {},
})
windowEvents.get('pointermove')({ clientX: startX - 100, clientY: startY + 40 })
assert.equal(floating.el.style.left, '608px', 'floating outline drags horizontally')
assert.equal(floating.el.style.top, '52px', 'floating outline drags vertically')
windowEvents.get('pointerup')({})
const floatingRightHandle = floating.tree.children.find((child) =>
  child.props?.className?.includes('toc-side-resize-right'),
)
const floatingLeftHandle = floating.tree.children.find((child) =>
  child.props?.className?.includes('toc-side-resize-left'),
)
const floatingTopHandle = floating.tree.children.find((child) =>
  child.props?.className?.includes('toc-side-resize-top'),
)
const floatingBottomHandle = floating.tree.children.find((child) =>
  child.props?.className?.includes('toc-side-resize-bottom'),
)
const floatingCornerHandle = floating.tree.children.find((child) =>
  child.props?.className?.includes('toc-side-resize-corner'),
)
assert.ok(
  floatingLeftHandle &&
    floatingRightHandle &&
    floatingTopHandle &&
    floatingBottomHandle &&
    floatingCornerHandle,
  'floating outline exposes resize handles',
)
floatingRightHandle.props.onPointerDown({
  button: 0,
  clientX: 888,
  clientY: 100,
  preventDefault() {},
})
windowEvents.get('pointermove')({ clientX: 988, clientY: 100 })
assert.equal(floating.el.style.width, '380px', 'floating outline width follows the right-edge handle')
assert.equal(floating.el.style.height, '420px')
assert.equal(floating.el.style.left, '608px')
windowEvents.get('pointerup')({})
floatingBottomHandle.props.onPointerDown({
  button: 0,
  clientX: 700,
  clientY: 472,
  preventDefault() {},
})
windowEvents.get('pointermove')({ clientX: 700, clientY: 552 })
assert.equal(floating.el.style.height, '500px', 'floating outline height follows the bottom-edge handle')
assert.equal(floating.el.style.width, '380px')
assert.equal(floating.el.style.top, '52px')
windowEvents.get('pointerup')({})
floatingCornerHandle.props.onPointerDown({
  button: 0,
  clientX: 988,
  clientY: 552,
  preventDefault() {},
})
windowEvents.get('pointermove')({ clientX: 1038, clientY: 582 })
assert.equal(floating.el.style.width, '430px', 'floating outline corner handle resizes width')
assert.equal(floating.el.style.height, '530px', 'floating outline corner handle resizes height')
assert.equal(floating.el.style.left, '562px', 'the resized floating outline stays inside the conversation')
windowEvents.get('pointerup')({})
floatingLeftHandle.props.onPointerDown({
  button: 0,
  clientX: 562,
  clientY: 200,
  preventDefault() {},
})
windowEvents.get('pointermove')({ clientX: 532, clientY: 200 })
assert.equal(floating.el.style.width, '460px', 'floating outline width follows the left-edge handle')
assert.equal(floating.el.style.left, '532px', 'the left-edge handle keeps the right edge fixed')
assert.equal(floating.el.style.height, '530px')
windowEvents.get('pointerup')({})
floatingTopHandle.props.onPointerDown({
  button: 0,
  clientX: 700,
  clientY: 52,
  preventDefault() {},
})
windowEvents.get('pointermove')({ clientX: 700, clientY: 42 })
assert.equal(floating.el.style.height, '540px', 'floating outline height follows the top-edge handle')
assert.equal(floating.el.style.top, '42px', 'the top-edge handle keeps the bottom edge fixed')
assert.equal(floating.el.style.width, '460px')
windowEvents.get('pointerup')({})
assert.equal(localValues.get(mainFloatingSizeKey), '{"width":460,"height":540}')
root.scrollTop += 100
fireRoot('scroll')
floating.unmount()
render()
flush()
assert.equal(render().children[0].props.open, true, 'pinned outline stays open on scroll')
view = render()
floating = renderStandalone(view.children[0].type, view.children[0].props)
floating.tree.children
  .find((child) => child.props?.className === 'toc-tools')
  .children.find((child) => child.props?.['aria-label'] === 'pin')
  .props.onClick() // unpin
floating.unmount()
render()
flush()
assert.equal(localValues.get(pinnedKey), '0')
assert.equal(render().children[0].props.pinned, false)
view = render()
const heading = view.children[0].props.value.items[1].el
floating = renderStandalone(view.children[0].type, view.children[0].props)
floating.tree.children.find((child) => typeof child.props?.jump === 'function').props.jump(heading)
fireRoot('scroll')
floating.unmount()
render()
flush()
assert.equal(
  render().children[0].props.open,
  true,
  'directory click does not collapse an unpinned floating outline',
)
floating = renderStandalone(render().children[0].type, render().children[0].props)
root.scrollTop += 100
fireRoot('scroll')
floating.unmount()
render()
flush()
assert.equal(
  typeof render().children[0].props.reopen,
  'function',
  'reader scroll collapses an unpinned floating outline',
)
render().children[0].props.reopen()
flush()
assert.equal(render().children[0].props.open, true, 'remembered floating mode is used when reopening')
floating = renderStandalone(render().children[0].type, render().children[0].props)
assert.equal(floating.el.style.width, '460px', 'floating width is restored from storage')
assert.equal(floating.el.style.height, '540px', 'floating height is restored from storage')
floating.unmount()
render().children[0].props.onDock()
flush()
assert.equal(localValues.get(mainModeKey), 'docked')
view = render()
assert.equal(view.children[0].props.layer, 'main')
assert.equal(
  typeof view.children[0].props.onFloat,
  'function',
  'floating dock action returns to in-conversation dock',
)
const restoredDock = renderStandalone(view.children[0].type, view.children[0].props)
assert.equal(restoredDock.el.style.width, '420px', 'docked width is restored from storage')
assert.equal(root.style.marginRight, '432px')
restoredDock.unmount()

// Open mode is per-session and is not overwritten by preferred mode.
view.children[0].props.onFloat()
flush()
assert.equal(localValues.get(mainModeKey), 'floating')
history('main-B')
render().children[0].props.reopen()
flush()
assert.equal(render().children[0].props.open, true)
render().children[0].props.onDock()
flush()
assert.equal(localValues.get(mainModeKey), 'docked')
history('main-A')
assert.equal(render().children[0].props.open, true, 'already-open session keeps its actual floating mode')
assert.equal(localValues.get(mainModeKey), 'docked', 'switching sessions does not rewrite the preferred mode')
render().children[0].props.onClose()
flush()
render().children[0].props.reopen()
flush()
assert.equal(
  typeof render().children[0].props.onFloat,
  'function',
  'reopening after close uses the remembered docked mode',
)

// Side conversations default to floating and have their own mode preference.
view = history('side-A', 'embedded')
assert.equal(view.props.container, content, 'side outline portals into its conversation content')
assert.equal(typeof view.children[0].props.reopen, 'function')
view.children[0].props.reopen()
flush()
assert.equal(render().children[0].props.open, true, 'side conversation defaults to floating')
assert.equal(localValues.get(sideModeKey), undefined)
render().children[0].props.onDock()
flush()
assert.equal(localValues.get(sideModeKey), 'docked')
assert.equal(localValues.get(mainModeKey), 'docked')
view = render()
assert.equal(view.children[0].props.layer, 'side')
const sideDock = renderStandalone(view.children[0].type, view.children[0].props)
assert.equal(root.style.marginRight, '216px', 'side dock shrinks the embedded conversation body')
assert.equal(sideDock.el.style.width, '204px')
assert.equal(sideDock.el.style.left, '392px')
fullscreen = true
root.style.marginRight = ''
// Re-render to pick up the fullscreen layer; mounted root is a body portal.
sideDock.unmount()
const sideDockFull = renderStandalone(view.children[0].type, view.children[0].props)
assert.equal(sideDockFull.el.style.zIndex, '45', 'docked side outline stays above a fullscreen sidebar pane')
sideDockFull.unmount()
fullscreen = false
view = render()
view.children[0].props.onFloat()
flush()
assert.equal(localValues.get(sideModeKey), 'floating')
assert.equal(localValues.get(mainModeKey), 'docked', 'main and side preferences stay separate')
assert.equal(render().children[0].props.open, true)
render().children[0].props.onClose()
flush()
assert.equal(typeof render().children[0].props.reopen, 'function')
render().children[0].props.reopen()
flush()
assert.equal(render().children[0].props.open, true)
panelOpen = false
mutate(panel)
flush()
assert.equal(render(), undefined, 'collapsing the side conversation removes its open outline')
panelOpen = true
mutate(panel)
flush()
assert.equal(
  render().children[0].props.open,
  true,
  'reopening the side conversation restores its open outline',
)
render().children[0].props.onClose()
flush()
assert.equal(typeof render().children[0].props.reopen, 'function')

dispose()
unmount()
assert.equal(
  slots.size + observers.size + frames.size + events.size + windowEvents.size + documentEvents.size,
  0,
)
console.log(
  'Markdown TOC smoke passed: docked in-area layout, floating drag/pin/resize, mode and size memory, teardown',
)
