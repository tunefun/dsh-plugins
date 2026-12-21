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
  openTab(kind) {
    tabs.push({ kind, sessionId, tabId: ++opens })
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
let rows = [],
  visible,
  scans = 0,
  extractions = 0,
  highlights = 0,
  nextFrame = 0
const frames = new Map(),
  events = new Map(),
  observers = new Set()
const bounds = (top = 0) => ({ top, bottom: top + 600, height: 600 })
const marker = { closest: () => root }
const root = {
  nodeType: 1,
  scrollTop: 0,
  clientHeight: 600,
  get scrollHeight() {
    return rows.length * 600
  },
  closest: () => ({ dataset: { conversationVariant: 'main' } }),
  contains: (el) => el === marker || rows.some((row) => row.contains(el)),
  querySelector: () => null,
  querySelectorAll() {
    scans++
    return [...rows]
  },
  getBoundingClientRect: () => bounds(),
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
const source = await readFile(new URL('./lib/client.js', import.meta.url), 'utf8')
const browser = {
  __ModuleLoader__: {
    load(module) {
      entry = module
    },
  },
  MutationObserver,
  IntersectionObserver,
  ResizeObserver: Observer,
  requestAnimationFrame(fn) {
    frames.set(++nextFrame, fn)
    return nextFrame
  },
  cancelAnimationFrame(id) {
    frames.delete(id)
  },
}
root.ownerDocument = { defaultView: browser }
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
assert.equal(opens, 2, 'only a matching completed final reply auto-opens')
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
assert.equal(opens, 4, 'a new completed turn may auto-open')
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
events.get('scroll')?.()
dispose()
unmount()
assert.equal(
  tabs.length + slots.size + observers.size + listeners.size + mounted.size + frames.size + events.size,
  0,
)
console.log('Markdown TOC smoke passed: completion, history, cache, closed scroll, native layout, teardown')
