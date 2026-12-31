import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'

// Exercise the shipped browser entry without a real DSH profile.
const noop = () => {}
let entry,
  dispose,
  sessionId,
  chat,
  opens = 0,
  tabs = [],
  expanded = false,
  hostSession = null
const slots = new Map()
const mounted = new Set(),
  listeners = new Set()
const subscribe = (set) => (fn) => {
  set.add(fn)
  return () => set.delete(fn)
}
const notify = () => listeners.forEach((fn) => fn())
const bar = {
  mounted: { getSnapshot: () => hostSession ?? sessionId, subscribe: subscribe(mounted) },
  openTabs: { getSnapshot: () => tabs, subscribe: subscribe(listeners) },
  openTab(kind, options = {}) {
    tabs.push({ kind, sessionId: hostSession ?? sessionId, tabId: ++opens, ...options })
    expanded = true
    notify()
  },
  closeIn(id, tabId) {
    tabs = tabs.filter((tab) => tab.sessionId !== id || tab.tabId !== tabId)
    bar.adopted.get(id)?.removeTab?.(tabId)
    notify()
  },
  isExpanded: () => expanded,
  toggleExpanded() {
    expanded = !expanded
    notify()
  },
  adopted: new Map(),
}

function installPaneLayout(host, paneTabs) {
  let layout = {
    nodes: Object.fromEntries(
      paneTabs.map((tabs, index) => [
        `test-pane-${index}`,
        { kind: 'pane', id: `test-pane-${index}`, host: 'dock', tabs: [...tabs] },
      ]),
    ),
  }
  const store = {
    getSnapshot: () => ({ bySession: { [host]: { layout } } }),
    actions: {
      dropTab(id, tabId, paneId) {
        const nodes = { ...layout.nodes }
        const owner = Object.values(nodes).find((pane) => pane.tabs.includes(tabId))
        const target = nodes[paneId]
        if (!owner || !target) return
        target.tabs = [...target.tabs, tabId]
        owner.tabs = owner.tabs.filter((id) => id !== tabId)
        if (owner.tabs.length === 0) delete nodes[owner.id]
        layout = { ...layout, nodes }
      },
    },
  }
  bar.adopted.set(host, {
    store,
    removeTab(tabId) {
      const nodes = Object.fromEntries(
        Object.entries(layout.nodes).map(([id, pane]) => [
          id,
          { ...pane, tabs: pane.tabs.filter((id) => id !== tabId) },
        ]),
      )
      layout = { ...layout, nodes }
    },
  })
  return {
    nodes: () => layout.nodes,
    cleanup: () => bar.adopted.delete(host),
  }
}

// Keep hooks stable across Reader renders, attach its marker before layout effects,
// and release subscriptions and effects on each session switch.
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
  useLayoutEffect: effect,
  useEffect: effect,
  useSyncExternalStore(subscribe, snapshot) {
    effect(
      () =>
        subscribe(() => {
          dirty = true
        }),
      [subscribe],
    )
    return snapshot()
  },
}
function unmount() {
  for (const hook of hooks) hook.cleanup?.()
  hooks = []
  dirty = false
}

// A scroll viewport with one visible assistant row and any number of off-screen rows.
let variant = 'main',
  visibleWidth = 500,
  fullscreen = false,
  rows = [],
  visible,
  scans = 0,
  extractions = 0,
  highlights = 0,
  nextFrame = 0
const frames = new Map(),
  events = new Map(),
  observers = new Set()
const bounds = (top = 0) => ({ top, bottom: top + 600, height: 600, width: 500, left: 0, right: 500 })
const marker = { closest: () => root }
const root = {
  nodeType: 1,
  isConnected: true,
  get clientWidth() {
    return visibleWidth
  },
  clientLeft: 0,
  scrollTop: 0,
  clientHeight: 600,
  get scrollHeight() {
    return rows.length * 600
  },
  closest(selector) {
    if (selector.includes('data-sidebar-right-panel')) {
      return fullscreen
        ? {
            getAttribute: (name) => (name === 'data-sidebar-right-panel' ? 'fullscreen' : null),
          }
        : null
    }
    return { dataset: { conversationVariant: variant } }
  },
  contains: (el) => el === marker || rows.some((row) => row.contains(el)),
  querySelector: () => null,
  querySelectorAll() {
    scans++
    return [...rows]
  },
  getBoundingClientRect: () => ({ ...bounds(), width: visibleWidth, right: visibleWidth }),
  scrollTo({ top }) {
    root.scrollTop = top
  },
  addEventListener(name, fn) {
    let listeners = events.get(name)
    if (!listeners) {
      listeners = new Set()
      events.set(name, listeners)
    }
    listeners.add(fn)
  },
  removeEventListener(name, fn) {
    const listeners = events.get(name)
    if (!listeners) return
    listeners.delete(fn)
    if (!listeners.size) events.delete(name)
  },
}
function fireRoot(name, event) {
  for (const listener of [...(events.get(name) ?? [])]) listener(event)
}
function createRow(key, count) {
  const row = {
    nodeType: 1,
    dataset: { chatNodeKey: key, chatFlowKind: 'assistant-step' },
    parentElement: root,
    get isConnected() {
      return rows.includes(row)
    },
    matches: (selector) => selector.includes('data-chat-flow-kind'),
    closest: (selector) => (row.matches(selector) ? row : null),
    contains: (el) => el === row || headings.includes(el),
    querySelectorAll(selector) {
      if (!selector.includes('h1')) return []
      extractions++
      return headings
    },
    getBoundingClientRect: () => bounds(rows.indexOf(row) * 600 - root.scrollTop),
  }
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
      return bounds(row.getBoundingClientRect().top + i * 150)
    },
  }))
  row.headings = headings
  return row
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
function mutate(addedNodes, removedNodes = [], target = root) {
  for (const observer of [...observers]) {
    if (observer instanceof MutationObserver && observer.targets.has(root)) {
      observer.callback([{ type: 'childList', target, addedNodes, removedNodes }])
    }
  }
}
function triggerResize() {
  for (const observer of [...observers]) {
    if (!(observer instanceof ResizeObserver)) continue
    for (const target of [...observer.targets]) observer.callback([{ target }])
  }
}
const source = await readFile(new URL('./lib/client.js', import.meta.url), 'utf8')
const sessionValues = new Map()
const localValues = new Map()
const windowEvents = new Map()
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
    frames.set(++nextFrame, fn)
    return nextFrame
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
  addEventListener(name, fn) {
    windowEvents.set(name, fn)
  },
  removeEventListener(name, fn) {
    if (windowEvents.get(name) === fn) windowEvents.delete(name)
  },
}
const documentEvents = new Map()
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
runInNewContext(source, { ...browser, window: browser, URL }, { filename: 'lib/client.js' })
assert.equal(entry.id, '@tunefun/dsh-markdown-toc')
let externalReact = false
const plugin = entry.factory((name) => {
  assert.equal(name, 'react')
  externalReact = true
  return React
})
assert.ok(externalReact, 'React must be supplied by the host')
assert.ok(plugin.inject.includes('sidebarRight'))
plugin.apply({
  sidebarRight: bar,
  sidebarRightTabs: { register: () => noop },
  locale: { register: () => noop, bind: () => (key) => key },
  slots: {
    inject: (_, register) => register(),
    register({ name, key }, component) {
      const id = key === undefined ? name : `${name}:${key}`
      slots.set(id, component)
      return () => slots.delete(id)
    },
  },
  effect(fn) {
    dispose = fn()
  },
})
const Reader = slots.get('conversation.composer.dock')
assert.equal(typeof Reader, 'function')
const signals = new Set()
const useChat = (select) => {
  const value = select(chat)
  if (typeof value === 'string') signals.add(value)
  return value
}
const useDocumentPortal = () => 'Portal'
function render() {
  cursor = 0
  dirty = false
  const tree = Reader({ sessionId, useChat, useDocumentPortal, t: (key) => key })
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
    const left = Number.parseFloat(el.style.left) || 0
    const top = Number.parseFloat(el.style.top) || 0
    const width = Number.parseFloat(el.style.width) || 0
    const height = Number.parseFloat(el.style.height) || 0
    return { left, top, width, height, right: left + width, bottom: top + height }
  }
  function attachRefs(node) {
    if (!node || typeof node !== 'object') return
    if (node.props?.ref && typeof node.props.ref === 'object') node.props.ref.current = el
    for (const child of node.children ?? []) attachRefs(child)
  }
  attachRefs(tree)
  for (const commit of pending.splice(0)) commit()
  const ownHooks = hooks
  return {
    tree,
    el,
    unmount() {
      for (const hook of ownHooks) hook.cleanup?.()
      hooks = outer.hooks
      cursor = outer.cursor
      pending = outer.pending
      dirty = outer.dirty
    },
  }
}
function flush() {
  for (let i = 0; i < 12; i++) {
    if (dirty) render()
    for (const observer of observers) if (observer instanceof IntersectionObserver) observer.sample()
    if (!frames.size && !dirty) return
    for (const [id, fn] of [...frames]) {
      frames.delete(id)
      fn()
    }
  }
  assert.fail('render/animation loop did not settle')
}
function mount(id) {
  unmount()
  assert.equal(
    observers.size + events.size + listeners.size + mounted.size + frames.size,
    0,
    'release old reader',
  )
  sessionId = id
  chat = { nodes: new Map(), timeline: { turnOrder: [], turns: new Map() } }
  rows = []
  visible = undefined
  root.scrollTop = 0
}
function setTurn(turn, status, seq, reason = 'completed') {
  const { turnOrder, turns } = chat.timeline
  if (!turns.has(turn)) turnOrder.push(turn)
  const end = status === 'closed' ? { data: { reason: { kind: reason } } } : undefined
  const data = new Map()
  if (end && seq !== undefined) data.set('turn-tail', { closing: { finalNode: { seq } } })
  turns.set(turn, { turn, status, end, data })
}
function node(turn, seq, status, length) {
  const finalNode = status === 'running' ? undefined : { seq }
  return {
    kind: 'assistant-step',
    data: { turn, status, finalNode, blocks: [{ kind: 'text', text: 'x'.repeat(length) }] },
  }
}
function scroll(row) {
  visible = row
  root.scrollTop = rows.indexOf(row) * 600
  fireRoot('scroll')
  flush()
}
function append(
  turn,
  { seq = turn * 10, status = 'running', length = 1100, headings = 3, follow = true } = {},
) {
  const key = `step-${seq}`,
    row = createRow(key, headings)
  chat.nodes.set(key, node(turn, seq, status, length))
  rows.push(row)
  if (follow) {
    visible = row
    root.scrollTop = rows.indexOf(row) * 600
  }
  mutate([row])
  render()
  flush()
  return row
}
function update(row, status, length = 1100) {
  const key = row.dataset.chatNodeKey
  chat.nodes.set(key, node(chat.nodes.get(key).data.turn, Number(key.slice(5)), status, length))
  render()
  flush()
}
function history(id) {
  mount(id)
  setTurn(1, 'closed', 10)
  return append(1, { status: 'settled' })
}
function finish(
  turn,
  row,
  { reason = 'completed', status = 'settled', length = 1100, seq = turn * 10 } = {},
) {
  setTurn(turn, 'closed', seq, reason)
  update(row, status, length)
}
function closeTab() {
  bar.closeIn(sessionId, tabs.find((tab) => tab.sessionId === sessionId).tabId)
  flush()
}

const first = history('A')
assert.equal(opens, 0, 'initially settled turns are history')
const button = render()
assert.equal(button.type, 'Portal')
const { reopen } = button.children[0].props
reopen()
reopen()
flush()
assert.equal(opens, 1, 'manual opening must not duplicate tabs')
assert.ok(!render())
history('B')
assert.ok(render(), 'B must not inherit A’s tab')
history('A')
assert.equal(opens, 1, 'reuse the host layout without a new command')
assert.ok(!render())
closeTab()
const prior = history('A')
assert.ok(render(), 'the host-closed tab stays closed')
const baseline = { scans, extractions, highlights }
for (let i = 0; i < 20; i++) scroll(prior)
assert.deepEqual(
  { scans, extractions, highlights },
  baseline,
  'no global scan, extraction or highlight on closed scroll',
)

setTurn(2, 'open')
const beforeStream = extractions
const stream = append(2, { length: 1000 })
signals.clear()
for (let i = 1; i <= 20; i++) {
  update(stream, 'running', 1000 + i)
  // A token update rewrites children inside the existing reply row.
  mutate([{ nodeType: 1 }], [], stream)
}
assert.equal(signals.size, 1, 'token updates do not change the selected Turn signal')
assert.equal(extractions, beforeStream, 'no heading extraction during streaming')
assert.equal(opens, 1)
assert.ok(!render(), 'no floating button for a running reply')
finish(2, stream, { length: 1001 })
assert.equal(opens, 1, 'completion must not auto-open the main outline')
assert.equal(tabs.length, 0, 'completion leaves the native tab closed')
const completedButton = render()
assert.equal(completedButton.type, 'Portal', 'a completed reply offers the manual entry')
completedButton.children[0].props.reopen()
flush()
assert.equal(opens, 2, 'the user can open a completed reply manually')
closeTab()
const afterClose = { scans, extractions, highlights }
scroll(prior)
scroll(stream)
scroll(prior)
scroll(stream)
assert.deepEqual(
  { scans, extractions, highlights },
  afterClose,
  'reuse cached replies and skip closed highlights',
)
assert.equal(opens, 2, 'do not repeat the completed-turn trigger')
render().children[0].props.reopen()
flush()
assert.equal(opens, 3)
closeTab()

setTurn(3, 'open')
const tool = append(3, { seq: 29 })
update(tool, 'settled')
assert.equal(opens, 3, 'intermediate steps must not open the sidebar')
finish(3, tool, { seq: 30 })
assert.equal(opens, 3, 'a different closing seq must not activate an intermediate step')
for (const [turn, options] of [
  [4, { length: 1000 }],
  [5, { headings: 2 }],
  [6, { reason: 'aborted', status: 'interrupted' }],
  [7, { reason: 'error' }],
  [8, { reason: 'interrupted' }],
]) {
  setTurn(turn, 'open')
  const row = append(turn, { headings: options.headings })
  finish(turn, row, options)
  assert.equal(opens, 3, `turn ${turn} must not auto-open`)
}
scroll(prior)
setTurn(9, 'open')
const background = append(9, { follow: false })
finish(9, background)
assert.equal(opens, 3, 'do not steal focus from history')
scroll(background)
assert.equal(opens, 3, 'scrolling back must not replay a past completion')
rows.splice(rows.indexOf(background), 1)
mutate([], [background])
scroll(prior)
for (const observer of observers) assert.ok(!observer.targets.has(background), 'release removed rows')
setTurn(10, 'open')
const next = append(10)
finish(10, next)
assert.equal(opens, 3, 'another completed turn also stays closed')
assert.equal(render().type, 'Portal')
render().children[0].props.reopen()
flush()
assert.equal(opens, 4, 'manual opening still works for the latest reply')
setTurn(11, 'open')
const short = append(11)
finish(11, short, { length: 50 })
assert.equal(tabs.length, 1, 'short replies preserve the native tab')
assert.ok(!render())
for (let i = 0; i < 512; i++) {
  history(`session-${i}`)
  assert.ok(render())
}
history('A')
assert.ok(!render(), 'native layout survives switching sessions')
assert.equal(opens, 4)

// Main conversations default to the native sidebar and remember a floating mode.
const mainKind = '@tunefun/dsh-markdown-toc:outline'
const mainModeKey = '@tunefun/dsh-markdown-toc:mode:main'
const mainTabs = (id) => tabs.filter((tab) => tab.kind === mainKind && tab.sessionId === id)
assert.equal(localValues.get(mainModeKey), undefined, 'main mode starts at its sidebar default')
history('B')
render().children[0].props.reopen()
flush()
assert.equal(mainTabs('B').length, 1, 'default main mode opens the native sidebar tab')
history('A')
assert.equal(mainTabs('A').length, 1)
assert.ok(!render())
const mainBody = slots.get(`sidebar.right.pane.tab:${mainKind}`)
assert.equal(typeof mainBody, 'function')
const bodyView = renderStandalone(mainBody, { sessionId: 'A', t: (key) => key })
assert.equal(bodyView.tree.props.action.label, 'float')
bodyView.tree.props.action.onClick()
bodyView.unmount()
render()
flush()
assert.equal(localValues.get(mainModeKey), 'floating', 'docking to floating remembers the main mode')
assert.equal(mainTabs('A').length, 0, 'floating mode closes the native sidebar tab')
assert.equal(bar.isExpanded(), false, 'closing the last sidebar tab collapses the sidebar')
assert.equal(mainTabs('B').length, 1, 'another session keeps its already-open native tab')
let mainFloat = render()
assert.equal(mainFloat.type, 'Portal')
let mainFloatProps = mainFloat.children[0].props
assert.equal(mainFloatProps.open, true)
assert.equal(mainFloatProps.layer, 'main')
assert.equal(mainFloatProps.dockLabel, 'sidebarMode')
assert.equal(mainFloatProps.pinned, true, 'main floating outline defaults to pinned')
const mainDrawerView = renderStandalone(mainFloat.children[0].type, mainFloatProps)
assert.equal(mainDrawerView.tree.type, 'aside')
const mainHeader = mainDrawerView.tree.children[1]
assert.equal(typeof mainHeader.children[1].children[0].children[0].type, 'function', 'pin uses an icon')
assert.equal(mainHeader.children[1].children[0].props['aria-label'], 'pin')
assert.equal(mainHeader.children[1].children[0].props['aria-pressed'], true)
assert.equal(mainHeader.children[1].children[0].props.title, 'unpinTitle')
assert.equal(
  typeof mainHeader.children[1].children[1].children[0].type,
  'function',
  'sidebar dock uses an icon',
)
mainHeader.props.onPointerDown({
  button: 0,
  clientX: 300,
  clientY: 50,
  target: { closest: () => null },
  preventDefault() {},
})
windowEvents.get('pointermove')({ clientX: 200, clientY: 90 })
assert.equal(mainDrawerView.el.style.left, '128px', 'main floating outline can be dragged horizontally')
assert.equal(mainDrawerView.el.style.top, '52px', 'main floating outline can be dragged vertically')
windowEvents.get('pointerup')({})
root.scrollTop += 120
fireRoot('scroll')
mainDrawerView.unmount()
render()
flush()
assert.equal(
  render().children[0].props.open,
  true,
  'default pinned main floating outline stays open after scrolling the conversation',
)
render().children[0].props.onClose()
flush()
assert.equal(typeof render().children[0].props.reopen, 'function')
assert.equal(localValues.get(mainModeKey), 'floating', 'closing a floating outline keeps the preference')
render().children[0].props.reopen()
flush()
mainFloat = render()
assert.equal(mainFloat.children[0].props.open, true, 'next open uses the remembered floating mode')
assert.equal(mainTabs('A').length, 0)
mainFloat.children[0].props.onDock()
flush()
assert.equal(localValues.get(mainModeKey), 'sidebar', 'docking remembers the sidebar mode')
assert.equal(mainTabs('A').length, 1)
assert.ok(!render())
const bodyViewAgain = renderStandalone(mainBody, { sessionId: 'A', t: (key) => key })
bodyViewAgain.tree.props.action.onClick()
bodyViewAgain.unmount()
render()
flush()
assert.equal(localValues.get(mainModeKey), 'floating')
assert.equal(mainTabs('A').length, 0)
history('B')
assert.equal(
  localValues.get(mainModeKey),
  'floating',
  'opening another session does not change the preference',
)
assert.equal(mainTabs('B').length, 1, 'an already-open native sidebar directory stays in the sidebar')
assert.ok(!render(), 'the already-open native directory is not converted to the preferred floating mode')
closeTab()
render().children[0].props.reopen()
flush()
assert.equal(localValues.get(mainModeKey), 'floating')
assert.equal(mainTabs('B').length, 0)
assert.equal(render().children[0].props.open, true, 'after closing, the remembered floating mode is used')
render().children[0].props.onDock()
flush()
assert.equal(localValues.get(mainModeKey), 'sidebar')
assert.equal(mainTabs('B').length, 1)
history('A')
assert.equal(localValues.get(mainModeKey), 'sidebar')
assert.equal(mainTabs('A').length, 0)
assert.equal(
  render().children[0].props.open,
  true,
  'an already-open floating directory survives a session switch in its original mode',
)
assert.equal(render().children[0].props.layer, 'main')
history('B')
assert.equal(localValues.get(mainModeKey), 'sidebar')
assert.equal(mainTabs('B').length, 1)
assert.ok(!render())
closeTab()
render().children[0].props.reopen()
flush()
assert.equal(mainTabs('B').length, 1, 'closing and reopening uses the remembered sidebar mode')

// An embedded side conversation gets its own local drawer, never a native tab.
const nativeOpens = opens
const sideKey = '@tunefun/dsh-markdown-toc:side:side-A'
variant = 'embedded'
sessionValues.delete(sideKey)
mount('side-A')
setTurn(1, 'closed', 10)
append(1, { status: 'settled' })
let sidePortal = render()
assert.equal(sidePortal.type, 'Portal')
let sideProps = sidePortal.children[0].props
assert.equal(sideProps.open, false)
assert.equal(sideProps.value.items.length, 3)
assert.equal(opens, nativeOpens, 'side conversation must not open the main outline tab')
sideProps.onOpen()
flush()
let drawer = render()
assert.equal(drawer.children[0].props.open, true, 'manual open uses the local drawer')
assert.equal(sessionValues.get(sideKey), '1')
assert.equal(opens, nativeOpens)
const renderedDrawer = renderStandalone(drawer.children[0].type, drawer.children[0].props)
assert.equal(renderedDrawer.tree.type, 'aside')
assert.equal(renderedDrawer.tree.props['aria-label'], 'title')
assert.equal(renderedDrawer.el.style.width, '260px', 'side drawer fits the narrow conversation panel')
assert.equal(renderedDrawer.el.style.left, '228px')
assert.equal(renderedDrawer.el.style.zIndex, '15', 'normal side drawer stays below frame overlays')
fullscreen = true
visibleWidth = 1200
triggerResize()
assert.equal(renderedDrawer.el.style.zIndex, '45', 'open drawer rises above the fullscreen sidebar layer')
assert.equal(renderedDrawer.el.style.width, '280px', 'open drawer repositions for fullscreen width')
assert.equal(renderedDrawer.el.style.left, '908px')
fullscreen = false
visibleWidth = 500
triggerResize()
assert.equal(renderedDrawer.el.style.zIndex, '15', 'leaving fullscreen restores the normal overlay layer')
assert.equal(renderedDrawer.el.style.width, '260px')
const sideHeader = renderedDrawer.tree.children[1]
sideHeader.props.onPointerDown({
  button: 0,
  clientX: 300,
  clientY: 50,
  target: { closest: () => null },
  preventDefault() {},
})
assert.ok(windowEvents.has('pointermove'), 'header starts a drag')
windowEvents.get('pointermove')({ clientX: 200, clientY: 90 })
assert.equal(renderedDrawer.el.style.left, '128px', 'dragging moves the floating directory horizontally')
assert.equal(renderedDrawer.el.style.top, '52px', 'dragging moves the floating directory vertically')
windowEvents.get('pointerup')({})
assert.ok(!windowEvents.has('pointermove'), 'releasing the pointer ends the drag')
assert.ok(windowEvents.has('resize'), 'window resize handling remains after dragging')
const actions = renderedDrawer.tree.children[1].children[1]
assert.equal(actions.children[0].props['aria-pressed'], true)
assert.equal(actions.children[0].props.title, 'unpinTitle')
assert.equal(actions.children[0].props['aria-label'], 'pin')
assert.equal(typeof actions.children[0].children[0].type, 'function', 'pin is icon-only')
assert.equal(actions.children[1].props['aria-label'], 'split')
assert.equal(typeof actions.children[1].children[0].type, 'function', 'split is icon-only')
assert.equal(actions.children[2].props['aria-label'], 'close')
documentEvents.get('keydown')?.({ key: 'Escape' })
renderedDrawer.unmount()
flush()
assert.equal(documentEvents.size, 0, 'side drawer removes its keyboard listener')
assert.equal(windowEvents.size, 0, 'side drawer removes its resize listener')
assert.equal(render().children[0].props.open, false, 'Escape closes the side drawer')
fullscreen = true
visibleWidth = 1200
const closedSide = render()
const floatingHost = renderStandalone(closedSide.children[0].type, closedSide.children[0].props)
assert.equal(floatingHost.tree.props.layer, 'side')
const fullscreenButton = renderStandalone(floatingHost.tree.type, floatingHost.tree.props)
assert.equal(fullscreenButton.el.hidden, false, 'fullscreen side conversation shows its outline button')
assert.equal(fullscreenButton.el.style.zIndex, '45', 'fullscreen outline button sits above the sidebar pane')
fullscreenButton.unmount()
floatingHost.unmount()
fullscreen = false
visibleWidth = 500
drawer.children[0].props.onClose()
flush()
assert.equal(render().children[0].props.open, false, 'close keeps the floating entry')
assert.equal(sessionValues.get(sideKey), '0')

// Floating outlines default to pinned; unpinned outlines ignore directory clicks
// but collapse after a later reader scroll.
const pinnedKey = '@tunefun/dsh-markdown-toc:pinned'
render().children[0].props.onOpen()
flush()
drawer = render()
assert.equal(drawer.children[0].props.pinned, true, 'side floating outline defaults to pinned')
const pinnedView = renderStandalone(drawer.children[0].type, drawer.children[0].props)
const pinButton = pinnedView.tree.children[1].children[1].children[0]
assert.equal(pinButton.props['aria-label'], 'pin')
assert.equal(pinButton.props['aria-pressed'], true)
assert.equal(pinButton.props.title, 'unpinTitle')
const pinnedTop = root.scrollTop
root.scrollTop = pinnedTop + 100
fireRoot('scroll')
pinButton.props.onClick()
pinnedView.unmount()
render()
flush()
assert.equal(render().children[0].props.open, true, 'pinned outline stays open after scrolling the page')
assert.equal(render().children[0].props.pinned, false)
assert.equal(localValues.get(pinnedKey), '0')
const unpinnedDrawer = render()
const clickedHeading = unpinnedDrawer.children[0].props.value.items[1].el
const unpinnedView = renderStandalone(unpinnedDrawer.children[0].type, unpinnedDrawer.children[0].props)
const topBeforeClick = root.scrollTop
unpinnedView.tree.children[2].props.jump(clickedHeading)
fireRoot('scroll')
unpinnedView.unmount()
render()
flush()
assert.ok(root.scrollTop !== topBeforeClick, 'unpinned directory click still navigates')
assert.equal(
  render().children[0].props.open,
  true,
  'clicking a directory heading does not collapse an unpinned outline',
)
assert.equal(sessionValues.get(sideKey), '1')
const unpinnedAgain = renderStandalone(render().children[0].type, render().children[0].props)
root.scrollTop += 100
fireRoot('scroll')
unpinnedAgain.unmount()
render()
flush()
assert.equal(
  render().children[0].props.open,
  false,
  'a later reader scroll auto-collapses the unpinned outline',
)
assert.equal(sessionValues.get(sideKey), '0')
render().children[0].props.onTogglePinned()
flush()
assert.equal(localValues.get(pinnedKey), '1')
assert.equal(render().children[0].props.pinned, true)

setTurn(2, 'open')
const sideStream = append(2, { length: 1000 })
assert.ok(!render(), 'a running side reply has no directory entry')
finish(2, sideStream, { length: 1001 })
assert.equal(opens, nativeOpens)
drawer = render()
assert.equal(drawer.type, 'Portal', 'completed side reply offers the manual entry')
assert.equal(drawer.children[0].props.open, false, 'side completion does not open the drawer')
assert.equal(sessionValues.get(sideKey), '0')
drawer.children[0].props.onOpen()
flush()
drawer = render()
assert.equal(drawer.children[0].props.open, true, 'manual open works after side completion')
assert.equal(sessionValues.get(sideKey), '1')
const sideHeading = drawer.children[0].props.value.items[1].el
const originalTop = root.scrollTop
const pinnedJumpView = renderStandalone(drawer.children[0].type, drawer.children[0].props)
pinnedJumpView.tree.children[2].props.jump(sideHeading)
fireRoot('scroll')
pinnedJumpView.unmount()
render()
flush()
assert.ok(root.scrollTop !== originalTop, 'side outline jumps within its own conversation')
assert.equal(render().children[0].props.open, true, 'pinned outline stays open after a directory click')
assert.equal(sessionValues.get(sideKey), '1')
mount('side-A')
setTurn(1, 'closed', 10)
append(1, { status: 'settled' })
assert.equal(render().children[0].props.open, true, 'side drawer open state survives a remount')
const sideModeKey = '@tunefun/dsh-markdown-toc:mode:side'
const sidePaneKey = '@tunefun/dsh-markdown-toc:side-pane:side-A'
const splitDrawer = render()
splitDrawer.children[0].props.onDock()
flush()
const sidePaneKind = '@tunefun/dsh-markdown-toc:side'
const sidePaneTabs = tabs.filter((tab) => tab.kind === sidePaneKind)
assert.equal(sidePaneTabs.length, 1, 'split action opens one native side-outline tab')
const sidePaneTab = sidePaneTabs[0]
assert.equal(sidePaneTab.preferNewPane, true, 'the native tab requests a split pane')
assert.ok(sidePaneTab.params?.token, 'the native tab receives its own channel token')
assert.ok(!render(), 'moving to a split pane removes the overlay drawer and its button')
assert.equal(sessionValues.get(sideKey), '0')
assert.equal(localValues.get(sideModeKey), 'split', 'docking remembers the side mode')
assert.ok(sessionValues.get(sidePaneKey), 'the side pane binding is remembered for its session')
const sideBody = slots.get(`sidebar.right.pane.tab:${sidePaneKind}`)
assert.equal(typeof sideBody, 'function')
const paneProps = {
  t: (key) => key,
  useTabInfo: () => ({ tab: { navigation: { params: sidePaneTab.params } } }),
}
const paneView = renderStandalone(sideBody, paneProps)
assert.equal(typeof paneView.tree.type, 'function')
assert.equal(paneView.tree.props.value.items.length, 3)
assert.equal(paneView.tree.props.action.label, 'float', 'split pane exposes the return-to-floating action')
const paneElement = paneView.tree
paneView.unmount()
const panePanel = renderStandalone(paneElement.type, paneElement.props)
assert.equal(panePanel.tree.type, 'div')
const paneAction = panePanel.tree.children.find((child) => child?.type === 'button')
const paneNav = panePanel.tree.children.find((child) => child?.type === 'nav')
assert.equal(paneAction.props.className, 'toc-float-action')
assert.equal(paneAction.props['aria-label'], 'float')
assert.equal(typeof paneAction.children[0].type, 'function', 'return-to-floating is icon-only')
assert.ok(
  paneNav && !paneNav.children.includes(paneAction),
  'return-to-floating overlays the panel outside list flow',
)
panePanel.unmount()

// Closing a split pane keeps the remembered split preference for the next open.
bar.closeIn(sidePaneTab.sessionId, sidePaneTab.tabId)
flush()
const afterPaneClose = render()
assert.equal(afterPaneClose.children[0].props.open, false, 'closing the pane restores the floating entry')
assert.equal(afterPaneClose.children[0].props.value.items.length, 3)
assert.equal(localValues.get(sideModeKey), 'split')
assert.equal(sessionValues.get(sidePaneKey), undefined, 'manual pane close clears its binding')
const paneGone = renderStandalone(sideBody, paneProps)
assert.equal(paneGone.tree.children[0], 'gone', 'closed pane channel no longer exposes DOM references')
paneGone.unmount()
afterPaneClose.children[0].props.onOpen()
flush()
const reopenedSidePanes = tabs.filter((tab) => tab.kind === sidePaneKind)
assert.equal(reopenedSidePanes.length, 1, 'remembered split mode opens a native pane next time')
assert.notEqual(reopenedSidePanes[0].tabId, sidePaneTab.tabId)
assert.ok(!render(), 'remembered split mode does not open the floating drawer')
const secondPane = reopenedSidePanes[0]
const secondPaneProps = {
  t: (key) => key,
  useTabInfo: () => ({ tab: { navigation: { params: secondPane.params } } }),
}
const secondPaneView = renderStandalone(sideBody, secondPaneProps)
const splitLayout = installPaneLayout('side-A', [['test-side-chat'], [secondPane.tabId]])
secondPaneView.tree.props.action.onClick()
secondPaneView.unmount()
flush()
assert.ok(!tabs.some((tab) => tab.tabId === secondPane.tabId), 'Float action closes the split pane')
const remainingPanes = Object.values(splitLayout.nodes())
assert.equal(remainingPanes.length, 1, 'emptying the directory pane merges the split away')
assert.deepEqual(remainingPanes[0].tabs, ['test-side-chat'], 'the neighbouring pane and its tab remain')
assert.equal(bar.isExpanded(), true, 'the sidebar remains open while another pane still has tabs')
splitLayout.cleanup()
assert.equal(localValues.get(sideModeKey), 'floating', 'returning to floating remembers the side mode')
assert.equal(sessionValues.get(sideKey), '1')
const undocked = render()
assert.equal(undocked.children[0].props.open, true, 'Float action returns to the draggable drawer')
assert.equal(undocked.children[0].props.layer, 'side')
const closedChannel = renderStandalone(sideBody, secondPaneProps)
assert.equal(closedChannel.tree.children[0], 'gone')
closedChannel.unmount()
undocked.children[0].props.onClose()
flush()
const floatingAgain = render()
assert.equal(floatingAgain.children[0].props.open, false)
const paneTabsBeforeFloatingOpen = tabs.filter((tab) => tab.kind === sidePaneKind).length
floatingAgain.children[0].props.onOpen()
flush()
assert.equal(render().children[0].props.open, true, 'remembered floating mode opens the drawer next time')
assert.equal(
  tabs.filter((tab) => tab.kind === sidePaneKind).length,
  paneTabsBeforeFloatingOpen,
  'remembered floating mode does not create a native pane',
)
render().children[0].props.onClose()
flush()
setTurn(3, 'open')
const hiddenSide = append(3, { length: 1100 })
visibleWidth = 0
finish(3, hiddenSide, { length: 1100 })
assert.ok(!render(), 'hidden side conversation has no visible entry')
visibleWidth = 500
visible = undefined
flush()
scroll(hiddenSide)
const completedSide = render()
assert.equal(completedSide.type, 'Portal', 'completed side reply is available once visible')
assert.equal(completedSide.children[0].props.open, false, 'visibility does not auto-open the side drawer')

// Side conversations remember their own mode and keep an already-open mode
// when another side conversation changes the preference.
completedSide.children[0].props.onOpen()
flush()
assert.equal(render().children[0].props.open, true)
assert.equal(localValues.get(sideModeKey), 'floating')
mount('side-B')
setTurn(1, 'closed', 10)
append(1, { status: 'settled' })
render().children[0].props.onOpen()
flush()
assert.equal(
  render().children[0].props.open,
  true,
  'a new side conversation starts with the remembered floating mode',
)
render().children[0].props.onDock()
flush()
assert.equal(localValues.get(sideModeKey), 'split')
mount('side-A')
setTurn(1, 'closed', 10)
append(1, { status: 'settled' })
assert.equal(
  localValues.get(sideModeKey),
  'split',
  'switching to an already-open side conversation keeps the preference',
)
const restoredSide = render()
assert.equal(restoredSide.children[0].props.open, true, 'the already-open side directory stays floating')
assert.equal(restoredSide.children[0].props.layer, 'side')
assert.equal(
  tabs.filter((tab) => tab.kind === sidePaneKind).length,
  0,
  'restoring floating mode does not create a pane',
)
restoredSide.children[0].props.onClose()
flush()
render().children[0].props.onOpen()
flush()
assert.equal(localValues.get(sideModeKey), 'split')
const reopenedAfterSwitch = tabs.filter((tab) => tab.kind === sidePaneKind)
assert.equal(reopenedAfterSwitch.length, 1, 'after closing, the remembered split mode is used')
const afterSwitchPaneProps = {
  t: (key) => key,
  useTabInfo: () => ({ tab: { navigation: { params: reopenedAfterSwitch[0].params } } }),
}
const afterSwitchPaneView = renderStandalone(sideBody, afterSwitchPaneProps)
afterSwitchPaneView.tree.props.action.onClick()
afterSwitchPaneView.unmount()
flush()
assert.equal(localValues.get(sideModeKey), 'floating')
assert.equal(
  render().children[0].props.open,
  true,
  'returning from that pane restores the floating directory',
)
render().children[0].props.onClose()
flush()

// An unmounted side conversation also closes the native pane it owns.
mount('side-cleanup')
setTurn(1, 'closed', 10)
append(1, { status: 'settled' })
render().children[0].props.onOpen()
flush()
render().children[0].props.onDock()
flush()
const ownedPane = tabs.find((tab) => tab.kind === sidePaneKind)
assert.ok(ownedPane, 'side conversation requested its own native pane')
assert.ok(slots.get(`sidebar.right.pane.tab:${sidePaneKind}`), 'side pane body remains registered')
mount('side-next')
assert.ok(!tabs.some((tab) => tab.tabId === ownedPane.tabId), 'unmount closes its owned native pane')

// A native pane survives a main-session switch and reattaches on return.
setTurn(1, 'closed', 10)
append(1, { status: 'settled' })
render().children[0].props.onOpen()
flush()
const restoredPaneTab = tabs.find((tab) => tab.kind === sidePaneKind)
assert.ok(restoredPaneTab, 'remembered split mode opened a pane for the side conversation')
sessionId = 'other-main-host'
unmount()
assert.ok(
  tabs.some((tab) => tab.tabId === restoredPaneTab.tabId),
  'switching the main session preserves the side directory pane',
)
mount('side-next')
setTurn(1, 'closed', 10)
append(1, { status: 'settled' })
assert.ok(!render(), 'returning to the side conversation reattaches its native pane')
assert.equal(localValues.get(sideModeKey), 'split', 'reattaching does not change the side mode preference')
const restoredPaneProps = {
  t: (key) => key,
  useTabInfo: () => ({ tab: { navigation: { params: restoredPaneTab.params } } }),
}
const restoredPaneView = renderStandalone(sideBody, restoredPaneProps)
assert.equal(restoredPaneView.tree.props.action.label, 'float')
restoredPaneView.tree.props.action.onClick()
restoredPaneView.unmount()
flush()
assert.equal(localValues.get(sideModeKey), 'floating')
assert.equal(render().children[0].props.open, true, 'the reattached pane can return to floating')

// Switching between side-chat tabs unmounts the old conversation view while
// its sidebar tab remains open. The split pane and binding must survive.
mount('side-tabs')
setTurn(1, 'closed', 10)
append(1, { status: 'settled' })
render().children[0].props.onDock()
flush()
const tabSwitchPane = tabs.find((tab) => tab.kind === sidePaneKind)
assert.ok(tabSwitchPane, 'side conversation opened its directory pane')
const sideChatTab = {
  kind: 'sidechat',
  sessionId: 'side-tabs',
  tabId: 'test-side-chat',
  contentId: 'dsh-resource://sidechat/session/side-tabs',
}
tabs.push(sideChatTab)
unmount()
assert.ok(
  tabs.some((tab) => tab.tabId === tabSwitchPane.tabId),
  'switching to another side-chat tab keeps the directory pane',
)
assert.ok(
  sessionValues.get('@tunefun/dsh-markdown-toc:side-pane:side-tabs'),
  'switching side-chat tabs keeps the saved pane binding',
)
mount('side-tabs')
setTurn(1, 'closed', 10)
append(1, { status: 'settled' })
assert.ok(!render(), 'returning to the side-chat tab reattaches its directory pane')
const tabSwitchProps = {
  t: (key) => key,
  useTabInfo: () => ({ tab: { navigation: { params: tabSwitchPane.params } } }),
}
const tabSwitchView = renderStandalone(sideBody, tabSwitchProps)
tabSwitchView.tree.props.action.onClick()
tabSwitchView.unmount()
flush()
assert.equal(render().children[0].props.open, true, 'the restored pane can still return to floating')
tabs = tabs.filter((tab) => tab !== sideChatTab)

// An open side directory pane follows the active side-chat tab, adopting it
// even when that tab never created a pane of its own.
hostSession = 'shared-main'
mount('side-X')
setTurn(1, 'closed', 10)
append(1, { status: 'settled' })
render().children[0].props.onOpen()
flush()
render().children[0].props.onDock()
flush()
const sharedPane = tabs.find((tab) => tab.kind === sidePaneKind)
assert.ok(sharedPane, 'first side chat opened a split directory pane')
const virtualChats = [
  {
    kind: 'sidechat',
    sessionId: 'shared-main',
    tabId: 'test-chat-X',
    contentId: 'dsh-resource://sidechat/session/side-X',
  },
  {
    kind: 'sidechat',
    sessionId: 'shared-main',
    tabId: 'test-chat-Y',
    contentId: 'dsh-resource://sidechat/session/side-Y',
  },
]
tabs.push(...virtualChats)
mount('side-Y')
setTurn(1, 'closed', 10)
append(1, { status: 'settled' })
assert.ok(!render(), 'another side chat adopts the existing split pane instead of opening floating')
const adoptedBinding = JSON.parse(sessionValues.get('@tunefun/dsh-markdown-toc:side-pane:side-Y'))
assert.equal(adoptedBinding.tabId, String(sharedPane.tabId), 'the second side chat shares the open pane')
const sharedPaneProps = {
  t: (key) => key,
  useTabInfo: () => ({ tab: { navigation: { params: sharedPane.params } } }),
}
const adoptedView = renderStandalone(sideBody, sharedPaneProps)
assert.equal(adoptedView.tree.props.value.id, 'side-Y', 'pane content follows the newly active side chat')
adoptedView.unmount()
mount('side-X')
setTurn(1, 'closed', 10)
append(1, { status: 'settled' })
assert.ok(!render(), 'switching back keeps the same shared split pane')
const restoredXView = renderStandalone(sideBody, sharedPaneProps)
assert.equal(restoredXView.tree.props.value.id, 'side-X', 'pane content switches back to the first side chat')
restoredXView.unmount()
tabs = tabs.filter((tab) => !virtualChats.includes(tab))
hostSession = null

fireRoot('scroll')
dispose()
unmount()
assert.equal(
  tabs.length +
    slots.size +
    observers.size +
    listeners.size +
    mounted.size +
    frames.size +
    events.size +
    windowEvents.size +
    documentEvents.size,
  0,
)
console.log(
  'Markdown TOC smoke passed: manual-only opening, modes, drag, pin/scroll, undock, session restore, fullscreen, teardown',
)
