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
  tabs = []
const slots = new Map()
const mounted = new Set(),
  listeners = new Set()
const subscribe = (set) => (fn) => {
  set.add(fn)
  return () => set.delete(fn)
}
const notify = () => listeners.forEach((fn) => fn())
const bar = {
  mounted: { getSnapshot: () => sessionId, subscribe: subscribe(mounted) },
  openTabs: { getSnapshot: () => tabs, subscribe: subscribe(listeners) },
  openTab(kind, options = {}) {
    tabs.push({ kind, sessionId, tabId: ++opens, ...options })
    notify()
  },
  closeIn(id, tabId) {
    tabs = tabs.filter((tab) => tab.sessionId !== id || tab.tabId !== tabId)
    notify()
  },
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
    events.set(name, fn)
  },
  removeEventListener(name, fn) {
    if (events.get(name) === fn) events.delete(name)
  },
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
  },
  localStorage: {
    getItem: (key) => localValues.get(key) ?? null,
    setItem: (key, value) => localValues.set(key, String(value)),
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
runInNewContext(source, { ...browser, window: browser }, { filename: 'lib/client.js' })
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
  events.get('scroll')?.()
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
const actions = renderedDrawer.tree.children[1].children[1]
assert.equal(actions.children[0].props['aria-pressed'], true)
assert.equal(actions.children[0].props.title, 'autoCollapseTitle')
assert.equal(actions.children[1].props['aria-label'], 'split')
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

// The header button toggles whether a side outline closes after heading navigation.
const autoCollapseKey = '@tunefun/dsh-markdown-toc:auto-collapse'
render().children[0].props.onOpen()
flush()
drawer = render()
const withToggle = renderStandalone(drawer.children[0].type, drawer.children[0].props)
const toggle = withToggle.tree.children[1].children[1].children[0]
toggle.props.onClick()
withToggle.unmount()
render()
flush()
assert.equal(localValues.get(autoCollapseKey), '0')
assert.equal(render().children[0].props.autoCollapse, false)
assert.equal(render().children[0].props.open, true)
const silentJump = render().children[0].props.value.items[1].el
render().children[0].props.jump(silentJump)
flush()
assert.equal(render().children[0].props.open, true, 'auto-collapse off keeps the drawer after jump')
assert.equal(sessionValues.get(sideKey), '1')
render().children[0].props.onToggleAutoCollapse()
flush()
assert.equal(render().children[0].props.autoCollapse, true)
assert.equal(localValues.get(autoCollapseKey), '1')
render().children[0].props.onClose()
flush()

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
drawer.children[0].props.jump(sideHeading)
flush()
assert.ok(root.scrollTop !== originalTop, 'side outline jumps within its own conversation')
assert.equal(render().children[0].props.open, false, 'jump closes the overlay to reveal the target')
assert.equal(sessionValues.get(sideKey), '0')

render().children[0].props.onOpen()
flush()
assert.equal(sessionValues.get(sideKey), '1')
mount('side-A')
setTurn(1, 'closed', 10)
append(1, { status: 'settled' })
assert.equal(render().children[0].props.open, true, 'side drawer open state survives a remount')
const splitDrawer = render()
splitDrawer.children[0].props.onSplit()
flush()
const sidePaneKind = '@tunefun/dsh-markdown-toc:side'
const sidePaneTabs = tabs.filter((tab) => tab.kind === sidePaneKind)
assert.equal(sidePaneTabs.length, 1, 'split action opens one native side-outline tab')
const sidePaneTab = sidePaneTabs[0]
assert.equal(sidePaneTab.preferNewPane, true, 'the native tab requests a split pane')
assert.ok(sidePaneTab.params?.token, 'the native tab receives its own channel token')
assert.ok(!render(), 'moving to a split pane removes the overlay drawer and its button')
assert.equal(sessionValues.get(sideKey), '0')
const sideBody = slots.get(`sidebar.right.pane.tab:${sidePaneKind}`)
assert.equal(typeof sideBody, 'function')
const paneProps = {
  t: (key) => key,
  useTabInfo: () => ({ tab: { navigation: { params: sidePaneTab.params } } }),
}
const paneView = renderStandalone(sideBody, paneProps)
assert.equal(typeof paneView.tree.type, 'function')
assert.equal(paneView.tree.props.value.items.length, 3)
paneView.unmount()
bar.closeIn(sidePaneTab.sessionId, sidePaneTab.tabId)
flush()
assert.equal(render().children[0].props.value.items.length, 3, 'closing the pane restores the floating entry')
const paneGone = renderStandalone(sideBody, paneProps)
assert.equal(paneGone.tree.children[0], 'gone', 'closed pane channel no longer exposes DOM references')
paneGone.unmount()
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

// An unmounted side conversation also closes the native pane it owns.
mount('side-cleanup')
setTurn(1, 'closed', 10)
append(1, { status: 'settled' })
render().children[0].props.onOpen()
flush()
render().children[0].props.onSplit()
flush()
const ownedPane = tabs.find((tab) => tab.kind === sidePaneKind)
assert.ok(ownedPane, 'side conversation requested its own native pane')
assert.ok(slots.get(`sidebar.right.pane.tab:${sidePaneKind}`), 'side pane body remains registered')
mount('side-next')
assert.ok(!tabs.some((tab) => tab.tabId === ownedPane.tabId), 'unmount closes its owned native pane')

events.get('scroll')?.()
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
  'Markdown TOC smoke passed: manual-only opening, history, cache, native layout, side drawer, fullscreen layering, auto-collapse, split pane, teardown',
)
