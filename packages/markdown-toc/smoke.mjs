import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'

// Exercise the shipped browser entry, not a source import or a real DSH profile.
const noop = () => {}
let entry, frame, mutate, unmount, dispose, Reader, sessionId, row
const bindings = new Map()
const nodes = new Map()
const slots = new Map()
const listeners = new Set()
let tabs = [], opens = 0
const notify = () => listeners.forEach(fn => fn())
const bar = {
  mounted: { getSnapshot: () => sessionId, subscribe: () => noop },
  openTabs: {
    getSnapshot: () => tabs,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
  },
  openTab(kind) {
    tabs.push({ kind, sessionId, tabId: ++opens })
    notify()
  },
  closeIn(id, tabId) {
    tabs = tabs.filter(tab => tab.sessionId !== id || tab.tabId !== tabId)
    notify()
  },
}

const bounds = () => ({ top: 0, bottom: 600, height: 600 })
const root = {
  closest: () => ({ dataset: { conversationVariant: 'main' } }),
  contains: () => true, querySelector: () => null, querySelectorAll: () => [row],
  getBoundingClientRect: bounds, addEventListener: noop, removeEventListener: noop,
}
const React = {
  Fragment: Symbol('Fragment'),
  createElement: (type, props, ...children) => ({ type, props, children }),
  useRef: () => ({ current: { closest: () => root } }),
  useLayoutEffect: noop,
  useEffect(effect) { unmount ??= effect() },
  useSyncExternalStore: (_, snapshot) => snapshot(),
}
const source = await readFile(new URL('./lib/client.js', import.meta.url), 'utf8')
runInNewContext(source, {
  window: { __ModuleLoader__: { load(module) { entry = module } } },
  MutationObserver: class { constructor(fn) { mutate = fn } observe() {} disconnect() {} },
  ResizeObserver: class { observe() {} disconnect() {} },
  requestAnimationFrame(fn) { frame = fn; return 1 },
  cancelAnimationFrame() { frame = undefined },
}, { filename: 'lib/client.js' })
assert.equal(entry.id, '@tunefun/dsh-markdown-toc')
let externalReact = false
const plugin = entry.factory(name => {
  assert.equal(name, 'react')
  externalReact = true
  return React
})
assert.ok(externalReact, 'React must be supplied by the host')
assert.ok(plugin.inject.includes('sidebarRight'))
plugin.apply({
  sessions: { binding: id => bindings.get(id) },
  sidebarRight: bar,
  sidebarRightTabs: { register: () => noop },
  locale: { register: () => noop, bind: () => key => key },
  slots: {
    inject: (_, register) => register(),
    register({ name }, component) { slots.set(name, component); return () => slots.delete(name) },
  },
  effect(fn) { dispose = fn() },
})
Reader = slots.get('conversation.composer.dock')
assert.equal(typeof Reader, 'function')

function portal() {
  return Reader({ sessionId, useChat: select => select({ nodes }),
    useDocumentPortal: () => 'Portal', t: key => key }).children[1]
}
function mount(id) {
  unmount?.()
  unmount = undefined
  sessionId = id
  // Native inventory owns all sessions' tabs, including background sessions.
  if (!bindings.has(id)) bindings.set(id, { session: {} })
  nodes.clear()
  portal()
}
function show(key, status = 'settled', length = 1100) {
  nodes.set(key, { kind: 'assistant-step', data: { status, blocks: [{ kind: 'text', text: 'x'.repeat(length) }] } })
  row = {
    dataset: { chatNodeKey: key }, getBoundingClientRect: bounds,
    querySelectorAll: () => ['One', 'Two', 'Three'].map(textContent => ({
      textContent, tagName: 'H2', closest: () => null, getClientRects: () => [1], getBoundingClientRect: bounds,
    })),
  }
  mutate([{}])
  frame()
}

mount('A')
show('history')
show('interrupted', 'interrupted')
assert.equal(opens, 0, 'history must not open the sidebar')
const button = portal()
assert.equal(button.type, 'Portal')
const { reopen } = button.children[0].props
reopen()
reopen()
assert.equal(opens, 1, 'manual opening must not duplicate tabs')
assert.ok(!portal())
mount('B')
show('history')
assert.equal(opens, 1, 'B must not inherit A’s open tab')
mount('A')
show('interrupted', 'interrupted')
assert.equal(opens, 1, 'reuse A’s native tab without issuing an open command')
assert.ok(!portal())
mount('B')
bar.closeIn('A', tabs[0].tabId)
mount('A')
show('history')
assert.ok(portal(), 'a tab closed by the host stays closed')
portal().children[0].props.reopen()
bar.closeIn('A', tabs[0].tabId)
mount('B')
show('live', 'running', 1000)
assert.equal(opens, 2)
show('live', 'running', 1001)
assert.equal(opens, 3, 'auto-open when a live reply crosses the threshold')
bar.closeIn('B', tabs[0].tabId)
show('live', 'running')
show('history')
show('live', 'running')
assert.equal(opens, 3, 'respect manual dismissal during streaming and scrolling')
mount('A')
show('history')
mount('B')
show('live', 'running')
assert.equal(opens, 3, 'both sessions must remain closed')
portal().children[0].props.reopen()
assert.equal(opens, 4, 'manual reopening after dismissal')
bar.closeIn('B', tabs[0].tabId)
show('next', 'running')
assert.equal(opens, 5, 'a new live reply can open again')
show('short', 'settled', 50)
assert.equal(tabs.length, 1, 'a short reply must not overwrite native layout')
assert.ok(!portal())
const body = slots.get('sidebar.right.pane.tab')
assert.equal(body({ sessionId, t: key => key }).children[0], 'empty')
show('history')
assert.equal(body({ sessionId, t: key => key }).type, 'nav')
assert.equal(opens, 5)
for (let i = 0; i < 512; i++) {
  mount(`session-${i}`)
  show('history')
  assert.ok(portal())
  assert.equal(listeners.size, 0, 'no persistent tab watcher per session')
  bindings.delete(sessionId)
}
mount('B')
show('history')
assert.ok(!portal(), 'native layout survives more than 128 sessions')
assert.equal(opens, 5)
bar.closeIn('B', tabs[0].tabId)
show('next', 'running')
assert.equal(opens, 5, 'the already handled stream stays dismissed')
mount('A')
show('next', 'running')
assert.equal(opens, 6, 'different sessions may use identical stream keys')
dispose()
assert.equal(tabs.length, 0)
assert.equal(listeners.size, 0)
assert.equal(slots.size, 0)
console.log('Markdown TOC smoke passed: loader, history, streaming, reopening, sessions, teardown')
