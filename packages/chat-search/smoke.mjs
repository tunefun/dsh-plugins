import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import {
  SEARCH_ROW_SELECTOR,
  buildRawSearchText,
  collectSearchRows,
  normalizeWhitespace,
  rawRangeToRange,
  searchRawText,
} from './src/client/search.ts'
import { createSearchController } from './src/client/controller.ts'
import { isElementVisible, resolveOccurrence, selectedRangeIn, selectedTextIn } from './src/client/resolve.ts'

// --- Pure matching over raw text -------------------------------------------------

const textNode = (data) => ({
  nodeType: 3,
  data,
  ownerDocument: {
    createRange: () => ({
      startContainer: null,
      startOffset: 0,
      endContainer: null,
      endOffset: 0,
      setStart(node, offset) {
        this.startContainer = node
        this.startOffset = offset
      },
      setEnd(node, offset) {
        this.endContainer = node
        this.endOffset = offset
      },
    }),
  },
})

function rawOf(text, separators = [], nodeTexts) {
  const nodes = nodeTexts ?? [text]
  const segments = []
  let cursor = 0
  for (const node of nodes) {
    segments.push({ node: textNode(node), start: cursor, end: cursor + node.length })
    cursor += node.length
  }
  return { text, separators: new Set(separators), segments }
}

assert.equal(normalizeWhitespace('  a \n\t b  '), ' a b ')

// Case-insensitive literal matching.
{
  const raw = rawOf('Hello world')
  const result = searchRawText(raw, 'HELLO', 10)
  assert.deepEqual(result.matches, [{ start: 0, end: 5 }])
  assert.equal(result.total, 1)
  assert.equal(result.truncated, false)
  assert.deepEqual(searchRawText(raw, 'world', 10).matches, [{ start: 6, end: 11 }])
}

// Whitespace runs normalize on both sides, so a soft line break matches a phrase.
{
  const raw = rawOf('foo\n  bar')
  assert.deepEqual(searchRawText(raw, 'foo   bar', 10).matches, [{ start: 0, end: 9 }])
}

// A block separator stops a phrase from matching across paragraphs or rows.
{
  const raw = rawOf('first\nsecond', [5])
  assert.equal(searchRawText(raw, 'first second', 10).total, 0)
  assert.equal(searchRawText(raw, 'first', 10).total, 1)
  assert.equal(searchRawText(raw, 'second', 10).total, 1)
}

// Regular-expression metacharacters are literal, and every match counts.
{
  const raw = rawOf('a+b (c) a+b')
  const result = searchRawText(raw, '+b (', 10)
  assert.equal(result.total, 1)
  assert.deepEqual(result.matches, [{ start: 1, end: 5 }])
  assert.equal(searchRawText(rawOf('aaaa'), 'aa', 10).total, 2)
}

// Limit bounds the returned ranges while the full count stays accurate.
{
  const result = searchRawText(rawOf('aaa'), 'a', 2)
  assert.equal(result.matches.length, 2)
  assert.equal(result.total, 3)
  assert.equal(result.truncated, true)
}

// Blank queries never match.
assert.equal(searchRawText(rawOf('abc'), '   ', 10).total, 0)
assert.equal(searchRawText(rawOf('abc'), '', 10).total, 0)

// Ranges map back to the original text nodes, including across inline nodes.
{
  const raw = rawOf('Hello world', [], ['Hello ', 'world'])
  const match = searchRawText(raw, 'lo wo', 10).matches[0]
  assert.deepEqual(match, { start: 3, end: 8 })
  const range = rawRangeToRange(raw, match)
  assert.equal(range.startContainer, raw.segments[0].node)
  assert.equal(range.startOffset, 3)
  assert.equal(range.endContainer, raw.segments[1].node)
  assert.equal(range.endOffset, 2)
}

// --- DOM text collection over a small hand-built row ----------------------------

function fakeElement(tag, children = [], attrs = {}) {
  const el = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    childNodes: [],
    firstChild: null,
    nextSibling: null,
    parentElement: null,
    getAttribute: (name) => (name in attrs ? attrs[name] : null),
    hasAttribute: (name) => name in attrs,
    matches: (selector) => selector.split(',').some((part) => {
      const value = part.trim()
      if (value === '[data-text-interaction-exclude]') return 'data-text-interaction-exclude' in attrs
      if (value === '[data-code-block-banner]') return 'data-code-block-banner' in attrs
      if (value === '[data-clock]') return 'data-clock' in attrs
      if (value === '[inert]') return 'inert' in attrs
      if (value === '.sr-only') return attrs.class === 'sr-only'
      if (value === '.katex-mathml') return attrs.class === 'katex-mathml'
      return false
    }),
    closest: (selector) => (selector === '.katex' && attrs.katex ? el : null),
  }
  for (const child of children) append(el, child)
  return el
}
function fakeText(data) {
  return { nodeType: 3, data, nextSibling: null, parentElement: null }
}
function append(parent, child) {
  const previous = parent.childNodes[parent.childNodes.length - 1]
  if (previous) previous.nextSibling = child
  child.parentElement = parent.nodeType === 1 ? parent : null
  parent.childNodes.push(child)
  parent.firstChild = parent.childNodes[0]
}
function paragraph(...children) {
  return fakeElement('p', children)
}
function row(children) {
  const el = fakeElement('div', children)
  return el
}

{
  const hiddenButton = fakeElement('button', [fakeText('Copy')])
  const banner = fakeElement('div', [fakeText('python')], { 'data-code-block-banner': '' })
  const hidden = fakeElement('span', [fakeText('secret')], { hidden: '' })
  const untilFound = fakeElement('span', [fakeText('folded')], { hidden: 'until-found' })
  const clock = fakeElement('div', [fakeText('12:34')], { 'data-clock': 'start' })
  const first = paragraph(fakeText('Alpha '), fakeElement('strong', [fakeText('beta')]), fakeText(' gamma'), hiddenButton, hidden, untilFound, clock)
  const second = paragraph(fakeText('Delta'))
  const raw = buildRawSearchText([row([banner, first, second])])
  assert.ok(raw.text.includes('Alpha beta gamma'))
  assert.ok(raw.text.includes('folded'))
  assert.ok(!raw.text.includes('Copy'))
  assert.ok(!raw.text.includes('python'))
  assert.ok(!raw.text.includes('secret'))
  assert.ok(!raw.text.includes('12:34'), 'message action time is excluded')
  // Phrase spans inline <strong>, but not the paragraph boundary.
  assert.equal(searchRawText(raw, 'alpha beta gamma', 10).total, 1)
  assert.equal(searchRawText(raw, 'gamma Delta', 10).total, 0)
  assert.equal(searchRawText(raw, 'delta', 10).total, 1)
}

// --- Search scope rows ------------------------------------------------------------

{
  assert.ok(SEARCH_ROW_SELECTOR.includes('[data-chat-flow-kind="assistant-step"][data-chat-group-part="response"]'))
  assert.ok(SEARCH_ROW_SELECTOR.includes('[data-chat-flow-kind="user"]'))
  assert.ok(SEARCH_ROW_SELECTOR.includes('[data-chat-flow-kind="steering"]'))
  assert.ok(SEARCH_ROW_SELECTOR.includes('[data-chat-flow-kind="question-reply"]'))
  let captured = ''
  const scrollRoot = {
    querySelectorAll: (selector) => {
      captured = selector
      return []
    },
  }
  assert.deepEqual(collectSearchRows(scrollRoot), [])
  assert.ok(captured.includes('[data-chat-flow-kind="user"]'))
  assert.ok(captured.includes('[data-chat-flow-kind="steering"]'))
}

// --- Built browser entry registers the conversation host and shortcut --------------

// Occurrence ids are stable per content element and the open state is exclusive.
{
  const controller = createSearchController()
  const main = {}
  const embedded = {}
  const mainId = controller.occurrenceOf(main)
  assert.equal(controller.occurrenceOf(main), mainId)
  const embeddedId = controller.occurrenceOf(embedded)
  assert.notEqual(mainId, embeddedId)
  controller.open(mainId)
  assert.equal(controller.isOpen(mainId), true)
  assert.equal(controller.getState().request, 1)
  assert.equal(controller.getState().seed, null)
  controller.open(mainId)
  assert.equal(controller.getState().request, 2)
  const selectedRange = { marker: 'selection' }
  controller.open(embeddedId, 'selected words', selectedRange)
  assert.equal(controller.getState().seed, 'selected words')
  assert.equal(controller.getState().selection, selectedRange)
  assert.equal(controller.isOpen(mainId), false)
  assert.equal(controller.isOpen(embeddedId), true)
  controller.close(mainId)
  assert.equal(controller.isOpen(embeddedId), true, 'closing another occurrence is a no-op')
  controller.toggle(embeddedId)
  assert.equal(controller.getState().occurrence, null)
  assert.equal(controller.getState().seed, null)
  assert.equal(controller.getState().selection, null)
}

// --- Shortcut target resolution ---------------------------------------------------

function fakeContent(variant, { connected = true, width = 300, height = 400, visibility = 'visible', hosted = true } = {}) {
  const doc = { defaultView: { getComputedStyle: () => ({ visibility, display: 'block' }) }, getSelection: () => null }
  const content = {
    dataset: { conversationVariant: variant },
    isConnected: connected,
    ownerDocument: doc,
    getBoundingClientRect: () => ({ width, height }),
    closest: (selector) => (selector === '[data-conversation-content]' ? content : null),
    querySelector: (selector) => (selector === '[data-chat-search-host]' ? (hosted ? {} : null) : null),
    querySelectorAll: () => [],
    contains: (node) => node === content || (node !== null && typeof node === 'object' && node.inside === content),
  }
  return content
}
function fakeTarget(doc, { content = null, bar = false, pane = null } = {}) {
  return {
    ownerDocument: doc,
    closest(selector) {
      if (selector === '[data-chat-search-bar]') return bar ? {} : null
      if (selector === '[data-conversation-content]') return content
      if (selector === '[data-sidebar-chat]') return null
      if (selector === '[data-dockkit-pane]' || selector === '[data-sidebar-right-panel]') return pane
      return null
    },
  }
}

{
  assert.equal(isElementVisible(fakeContent('main')), true)
  assert.equal(isElementVisible(fakeContent('main', { connected: false })), false)
  assert.equal(isElementVisible(fakeContent('main', { width: 0 })), false)
  assert.equal(isElementVisible(fakeContent('main', { visibility: 'hidden' })), false)

  const controller = createSearchController()
  const embedded = fakeContent('embedded')
  const main = fakeContent('main')
  const doc = {
    defaultView: { getComputedStyle: () => ({ visibility: 'visible', display: 'block' }) },
    body: null,
    documentElement: null,
    querySelector: (selector) => (selector.includes('data-conversation-variant="main"') ? main : null),
  }
  const embeddedId = controller.occurrenceOf(embedded)
  const mainId = controller.occurrenceOf(main)

  // Focus inside an embedded transcript or composer resolves that occurrence.
  const inside = fakeTarget(doc, { content: embedded })
  const insideResolved = resolveOccurrence(inside, controller, () => null)
  assert.equal(insideResolved?.occurrence, embeddedId)
  assert.equal(insideResolved?.content, embedded)
  // Focus inside the open find bar addresses its own occurrence.
  controller.open(embeddedId)
  const barResolved = resolveOccurrence(fakeTarget(doc, { bar: true }), controller, () => null)
  assert.equal(barResolved?.occurrence, embeddedId)
  assert.equal(barResolved?.content, null)
  controller.close()
  // Focus on sidebar chrome resolves the visible embedded conversation in the pane.
  const hidden = fakeContent('embedded', { visibility: 'hidden' })
  const pane = { querySelectorAll: () => [hidden, embedded] }
  assert.equal(resolveOccurrence(fakeTarget(doc, { pane }), controller, () => null)?.occurrence, embeddedId)
  // Body focus prefers the last visible conversation (read-only composer blur),
  // then falls back to the main conversation.
  const body = fakeTarget(doc)
  doc.body = body
  doc.documentElement = body
  assert.equal(resolveOccurrence(body, controller, () => embedded)?.occurrence, embeddedId)
  assert.equal(resolveOccurrence(body, controller, () => hidden)?.occurrence, mainId)
  assert.equal(resolveOccurrence(body, controller, () => null)?.occurrence, mainId)
  // Focus elsewhere (e.g., a sidebar control) is left to the browser.
  assert.equal(resolveOccurrence(fakeTarget(doc), controller, () => embedded), null)
  // A blank hero conversation without a mounted find-bar host is left to the browser.
  assert.equal(resolveOccurrence(fakeTarget(doc, { content: fakeContent('main', { hosted: false }) }), controller, () => null), null)
  // Selected text inside the owning conversation seeds the query, normalized to one line.
  const selected = fakeContent('main')
  const selectedRange = {
    commonAncestorContainer: { inside: selected },
    cloneRange: () => ({ cloned: true }),
  }
  selected.ownerDocument.getSelection = () => ({
    isCollapsed: false,
    rangeCount: 1,
    toString: () => '  alpha \n  beta  ',
    getRangeAt: () => selectedRange,
  })
  assert.equal(selectedTextIn(selected), 'alpha beta')
  assert.equal(selectedRangeIn(selected)?.cloned, true)
  // Collapsed selections, selections outside the conversation, and whitespace-only ones do not seed.
  selected.ownerDocument.getSelection = () => ({ isCollapsed: true, rangeCount: 0, toString: () => 'x' })
  assert.equal(selectedTextIn(selected), null)
  assert.equal(selectedRangeIn(selected), null)
  selected.ownerDocument.getSelection = () => ({
    isCollapsed: false,
    rangeCount: 1,
    toString: () => 'sidebar text',
    getRangeAt: () => ({ commonAncestorContainer: { inside: null } }),
  })
  assert.equal(selectedTextIn(selected), null)
  assert.equal(selectedRangeIn(selected), null)
  selected.ownerDocument.getSelection = () => ({
    isCollapsed: false,
    rangeCount: 1,
    toString: () => '   \n\t ',
    getRangeAt: () => ({ commonAncestorContainer: { inside: selected } }),
  })
  assert.equal(selectedTextIn(selected), null)
  assert.equal(selectedRangeIn(selected), null)
}

const source = await readFile(new URL('./lib/client.js', import.meta.url), 'utf8')
let loaded
runInNewContext(source, {
  window: { __ModuleLoader__: { load(definition) { loaded = definition } } },
})
assert.equal(loaded.id, '@tunefun/dsh-chat-search')
const moduleExports = loaded.factory(() => ({}))
assert.equal(typeof moduleExports.apply, 'function')
assert.deepEqual(Array.from(moduleExports.inject), ['slots', 'locale'])

function createHost({ withShortcuts = true, overlapping = false } = {}) {
  const slots = []
  const fixed = new Map()
  const listeners = new Set()
  const catalogListeners = new Set()
  let entries = overlapping
    ? [{ id: 'other.find', modified: true, issue: null, binding: { code: 'KeyF', modifiers: ['control'] } }]
    : []
  const catalog = {
    getSnapshot: () => entries,
    subscribe: (fn) => { catalogListeners.add(fn); return () => catalogListeners.delete(fn) },
  }
  const shortcuts = {
    platform: 'windows',
    catalog,
    describeBinding: () => ({
      binding: { code: 'KeyF', modifiers: ['control'] }, keys: ['Ctrl', 'F'], issue: null, conflicts: [],
    }),
    registerFixed: (command) => {
      fixed.set(command.id, command)
      return () => fixed.delete(command.id)
    },
    observeFixedInput: (listener) => { listeners.add(listener); return () => listeners.delete(listener) },
  }
  const disposers = []
  const ctx = {
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
      return () => {}
    },
    locale: {
      register: () => () => {},
      bind: () => (key) => key,
    },
    slots: {
      inject(key, callback) {
        const dispose = callback()
        if (typeof dispose === 'function') disposers.push(dispose)
        return () => {}
      },
      register(options, component) {
        slots.push({ options, component })
        return () => {}
      },
    },
    inject(deps, callback) {
      if (withShortcuts && deps.includes('shortcuts')) callback({ locale: ctx.locale, shortcuts, effect: ctx.effect })
    },
  }
  return {
    ctx, slots, fixed, listeners, catalogListeners, disposers,
    setEntries(next) { entries = next; for (const fn of [...catalogListeners]) fn() },
  }
}

{
  const host = createHost()
  moduleExports.apply(host.ctx)
  assert.equal(host.slots.length, 1)
  const { options, component } = host.slots[0]
  assert.equal(options.name, 'conversation.composer.dock')
  assert.equal(options.id, 'tunefun-chat-search')
  assert.equal(options.locale, 'tunefunChatSearch')
  assert.equal(typeof component, 'function')
  assert.ok(host.fixed.has('chatSearch.find'))
  assert.equal(
    JSON.stringify(host.fixed.get('chatSearch.find').bindings),
    JSON.stringify([{ code: 'KeyF', modifiers: ['primary'] }]),
  )
  assert.equal(host.listeners.size, 1)
  assert.equal(host.fixed.get('chatSearch.find').label(), 'shortcutFind')

  // A user-saved Mod+F binding for another command makes the fixed row yield.
  host.setEntries([{ id: 'other.find', modified: true, issue: null, binding: { code: 'KeyF', modifiers: ['control'] } }])
  assert.ok(!host.fixed.has('chatSearch.find'))

  // The input observer yields together with the fixed row and resumes after it.
  const target = {
    closest: (selector) => selector === '[data-conversation-content]' ? target : null,
    querySelector: (selector) => (selector === '[data-chat-search-host]' ? {} : null),
    getAttribute: (name) => (name === 'data-conversation-session' ? 'session-1' : null),
    ownerDocument: { getSelection: () => null },
  }
  const dispatchFind = () => {
    let consumed = false
    const input = {
      type: 'keydown',
      gesture: {
        code: 'KeyF', control: true, alt: false, shift: false, meta: false, repeat: false, composing: false, defaultPrevented: false,
      },
      context: { modal: null, target, region: 'page' },
      consume() { consumed = true },
    }
    for (const listener of [...host.listeners]) listener(input)
    return consumed
  }
  assert.equal(dispatchFind(), false, 'yields while another command claims Mod+F')
  host.setEntries([])
  assert.ok(host.fixed.has('chatSearch.find'))
  assert.equal(dispatchFind(), true, 'consumes Mod+F inside a hosted conversation')

  for (const dispose of host.disposers) dispose()
  assert.ok(!host.fixed.has('chatSearch.find'))
}

// Without the shortcuts service, the host entry still registers.
{
  const host = createHost({ withShortcuts: false })
  moduleExports.apply(host.ctx)
  assert.equal(host.slots.length, 1)
  assert.equal(host.fixed.size, 0)
}

console.log('chat-search smoke: all checks passed')
