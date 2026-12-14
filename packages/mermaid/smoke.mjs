/**
 * Smoke-render the built layer outside the app.
 *
 * The client bundle is loaded with the shell's loader facade stubbed, its factory
 * is executed, and the fence layer component is rendered with `react-dom/server`.
 * Effects do not run here, so the card stops at its loading state; the point is
 * that the component tree renders at all and produces the compiled class names.
 *
 * Usage: node smoke.mjs [path/to/client.js]
 */
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = dirname(fileURLToPath(import.meta.url))
const target = process.argv[2] ?? join(root, 'lib/client.js')

/** Capture the registration instead of loading a real module system. */
let registration
globalThis.window = { __ModuleLoader__: { load(record) { registration = record } } }
/** The two DOM operations the factory performs for its stylesheet. */
const styleTags = []
const queries = []
globalThis.document = {
  querySelector: (selector) => {
    queries.push(selector)
    // Reject the shape a pre-folded id produces; the browser would throw here, so
    // the harness does too instead of quietly returning null.
    if (!/^style\[data-plugin-css="[^"\\]+"\]$/.test(selector)) {
      throw new Error(`Document.querySelector: '${selector}' is not a valid selector`)
    }
    return null
  },
  createElement: (tag) => {
    const element = { tag, attrs: {}, textContent: '', setAttribute(key, value) { this.attrs[key] = value } }
    styleTags.push(element)
    return element
  },
  head: { appendChild() {} },
}

const pluginRequire = createRequire(join(root, 'package.json'))
const moduleSource = readFileSync(target, 'utf8')
new Function('window', 'document', moduleSource)(globalThis.window, globalThis.document)
if (registration === undefined) throw new Error('smoke: the bundle registered no factory')

const exports = registration.factory((specifier) => {
  if (specifier === 'react') return pluginRequire('react')
  throw new Error(`smoke: unexpected module request ${specifier}`)
})
console.log(`factory ok: exports ${Object.keys(exports).join(', ')}`)
const expectedSelector = 'style[data-plugin-css="@tunefun/dsh-mermaid/index.module.css"]'
if (queries.length !== 1 || queries[0] !== expectedSelector) {
  throw new Error(`smoke: style guard used ${JSON.stringify(queries)} instead of ${expectedSelector}`)
}
console.log(`style tags installed: ${styleTags.length} ${styleTags.map(tag => JSON.stringify(tag.attrs)).join(' ')}`)

const React = pluginRequire('react')
const { renderToStaticMarkup } = pluginRequire('react-dom/server')

/** Apply against a recording context, keeping the registered components. */
const registered = []
const ctx = {
  effect(callback) { const dispose = callback(); if (typeof dispose === 'function') dispose() },
  on() { return () => true },
  theme: { getTheme: () => ({ revision: 1 }) },
  locale: { register: () => () => {} },
  slots: {
    inject(key, callback) { return callback() },
    register(options, component) {
      registered.push({ name: options.name, id: options.id, key: options.key, component })
      return () => {}
    },
  },
}
exports.apply(ctx)
console.log(`registered: ${registered.map(entry => `${entry.name}#${entry.id}${entry.key === undefined ? '' : `[${entry.key}]`}`).join(', ')}`)

const layer = registered.find(entry => entry.key === 'mermaid')
if (layer === undefined) throw new Error('smoke: no mermaid fence layer registered')

const html = renderToStaticMarkup(React.createElement(layer.component, {
  lang: 'mermaid',
  code: 'flowchart LR\n  A --> B',
  streaming: false,
  meta: undefined,
  children: React.createElement('pre', null, 'code block'),
  t: (key) => key,
  useTheme: () => 0,
}))
console.log(`rendered ${html.length} bytes of markup`)
const hashed = [...html.matchAll(/class="([^"]+)"/g)].map(match => match[1])
console.log(`class names: ${hashed.join(' | ')}`)
if (!hashed.some(name => /^[A-Za-z0-9]{6}_card$/.test(name))) {
  throw new Error('smoke: the card did not render with its compiled class name')
}

/*
 * Host half: it must register the model-facing guidance that this client renders
 * mermaid fences, under the `ui:*` name and position the shipped contributors use.
 */
const host = await import(pathToFileURL(join(root, 'index.js')).href)
if (host.inject?.includes('systemPrompt') !== true) throw new Error('smoke: host half does not inject systemPrompt')
const sections = []
host.apply({ systemPrompt: { section: (section) => { sections.push(section) } } })
if (sections.length !== 1) throw new Error(`smoke: host half registered ${sections.length} prompt sections`)
const [section] = sections
console.log(`prompt section: ${section.name} @ ${section.order} (${section.text.length} chars)`)
if (section.name !== 'ui:mermaid') throw new Error(`smoke: unexpected section name ${section.name}`)
// The reusable-presentation band: after DELIVERABLE_FILE_REFERENCES (9000), before
// the local-facts sections that start at WEB_SURFACE (10100).
if (!(section.order >= 9000 && section.order < 10100)) {
  throw new Error(`smoke: section order ${section.order} is outside the presentation band`)
}
for (const phrase of ['```mermaid', 'light or dark theme', 'chat column']) {
  if (!section.text.includes(phrase)) throw new Error(`smoke: guidance omits ${JSON.stringify(phrase)}`)
}
