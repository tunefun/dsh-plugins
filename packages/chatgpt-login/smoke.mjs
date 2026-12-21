/**
 * Smoke-check the built plugin outside the app.
 *
 * The browser bundle is loaded with the shell's loader facade stubbed, its
 * factory is executed with the page's two shared React modules, and the
 * account panel is rendered with `react-dom/server`. Effects do not run here,
 * so the panel stops at its loading state; the point is that the component
 * tree renders and produces its class names. The Host entry is imported
 * through the root forwarder, all five routes are registered against a
 * recording context, and a GET /state round-trip is exercised.
 *
 * Usage: node smoke.mjs [path/to/client.js]
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = dirname(fileURLToPath(import.meta.url))
const target = process.argv[2] ?? join(root, 'lib/client.js')
if (!existsSync(target)) throw new Error(`smoke: ${target} is missing — run \`pnpm run build\` first`)

/** Capture the registration instead of loading a real module system. */
let registration
const window = { __ModuleLoader__: { load(record) { registration = record } } }
/** The two DOM operations the factory performs for its stylesheet. */
const styleTags = []
const queries = []
const document = {
  querySelector(selector) {
    queries.push(selector)
    // Reject the shape a pre-folded id would produce; the browser would throw
    // here, so the harness does too instead of quietly returning null.
    if (!/^style\[data-plugin-css="[^"\\]+"\]$/.test(selector)) {
      throw new Error(`Document.querySelector: '${selector}' is not a valid selector`)
    }
    return null
  },
  createElement(tag) {
    const element = { tag, attrs: {}, textContent: '', setAttribute(key, value) { this.attrs[key] = value } }
    styleTags.push(element)
    return element
  },
  head: { appendChild() {} },
}

new Function('window', 'document', readFileSync(target, 'utf8'))(window, document)
assert.ok(registration, 'the bundle registered no factory')
assert.equal(registration.id, '@tunefun/dsh-chatgpt-login')
console.log(`bundle: ${registration.id}`)

const pluginRequire = createRequire(import.meta.url)
const React = pluginRequire('react')
const jsxRuntime = pluginRequire('react/jsx-runtime')
const { renderToStaticMarkup } = pluginRequire('react-dom/server')

const exports = registration.factory((specifier) => {
  if (specifier === 'react') return React
  if (specifier === 'react/jsx-runtime') return jsxRuntime
  throw new Error(`smoke: unexpected module request ${specifier}`)
})
assert.equal(typeof exports.apply, 'function')
assert.deepEqual([...exports.inject], ['slots', 'locale'])

const expectedSelector = 'style[data-plugin-css="@tunefun/dsh-chatgpt-login/index.css"]'
assert.deepEqual(queries, [expectedSelector])
assert.equal(styleTags.length, 1)
assert.equal(styleTags[0].attrs['data-plugin'], '@tunefun/dsh-chatgpt-login')
assert.equal(styleTags[0].attrs['data-plugin-css'], '@tunefun/dsh-chatgpt-login/index.css')
assert.ok(styleTags[0].textContent.includes('.tfl-panel'), 'the installed stylesheet has no panel rule')
console.log(`style tag installed: ${JSON.stringify(styleTags[0].attrs)}`)

/** Apply against a recording context, keeping the registered components. */
const dictionaries = {}
const registered = []
const injectedSlots = []
const ctx = {
  effect(callback) {
    const dispose = callback()
    if (typeof dispose === 'function') dispose()
  },
  locale: {
    register(ns, localeOrDicts, dict) {
      assert.equal(ns, 'chatgpt-login')
      if (typeof localeOrDicts === 'string') dictionaries[localeOrDicts] = dict
      else Object.assign(dictionaries, localeOrDicts)
      return () => {}
    },
  },
  slots: {
    inject(key, callback) {
      injectedSlots.push(key)
      return callback()
    },
    register(options, component) {
      registered.push({ options, component })
      return () => {}
    },
  },
}
exports.apply(ctx)

assert.equal(typeof dictionaries.en?.signIn, 'string')
assert.equal(typeof dictionaries.zh?.signIn, 'string')
assert.deepEqual(injectedSlots, ['settings.models.provider-card', 'sidebar.footer.action'])
assert.equal(registered.length, 2)
const providerRegistration = registered.find(entry => entry.options.name === 'settings.models.provider-card')
const sidebarRegistration = registered.find(entry => entry.options.name === 'sidebar.footer.action')
assert.ok(providerRegistration)
assert.ok(sidebarRegistration)
assert.equal(sidebarRegistration.options.id, '@tunefun/dsh-chatgpt-login/sidebar-usage')
assert.equal(sidebarRegistration.options.locale, 'chatgpt-login')
assert.equal(typeof sidebarRegistration.component, 'function')
const { options, component } = providerRegistration
assert.equal(options.name, 'settings.models.provider-card')
assert.equal(options.key, 'llm-pi-ai')
assert.equal(options.locale, 'chatgpt-login')
console.log(`registered: ${options.name}[${options.key}] locale=${options.locale}`)

const html = renderToStaticMarkup(React.createElement(component, {
  provider: { provider: 'openai-codex' },
  t: key => key,
}))
console.log(`rendered ${html.length} bytes of markup: ${html}`)
assert.match(html, /class="tfl-panel"/)
assert.match(html, />checking</)
assert.equal(component({ provider: { provider: 'anthropic' }, t: key => key }), null)

/*
 * Host half: imported through the package's root forwarder, so the emitted
 * lib/index.js is exercised as the loader will see it. A recording context
 * registers all five routes; GET /state returns the signed-out snapshot.
 */
const host = await import(pathToFileURL(join(root, 'index.js')).href)
assert.deepEqual([...host.inject], ['webServer', 'authorization', 'credentials', 'llm'])
assert.equal(typeof host.apply, 'function')

const routes = []
host.apply({
  effect(callback) {
    const dispose = callback()
    return () => {
      if (typeof dispose === 'function') dispose()
    }
  },
  logger: { warn() {} },
  webServer: {
    register(route) {
      routes.push(route)
      return () => {}
    },
  },
  authorization: {
    describe: () => undefined,
    cancel() {},
    begin: async () => ({ status: 'cancelled' }),
  },
  credentials: {
    describeRecord: async () => ({ configured: false, kind: null, writable: false }),
    readRecord: async () => undefined,
    deleteRecord: async () => {},
    modifyRecord: async () => undefined,
  },
  llm: { listProviders: () => [] },
})

assert.deepEqual(
  routes.map(route => route.path).sort(),
  ['/chatgpt-login/answer', '/chatgpt-login/cancel', '/chatgpt-login/logout', '/chatgpt-login/start', '/chatgpt-login/state', '/chatgpt-login/usage'],
)
assert.ok(routes.every(route => route.kind === 'exact' && route.auth === 'required' && typeof route.handler === 'function'))
console.log(`host routes: ${routes.map(route => route.path).join(', ')}`)

const stateRoute = routes.find(route => route.path === '/chatgpt-login/state')
const res = {
  statusCode: 0,
  headers: {},
  body: '',
  setHeader(name, value) { this.headers[name.toLowerCase()] = value },
  end(chunk) { this.body = chunk === undefined ? '' : String(chunk) },
}
await stateRoute.handler({ method: 'GET' }, res, { principal: { kind: 'owner' } })
assert.equal(res.statusCode, 200)
assert.equal(res.headers['cache-control'], 'no-store')
const payload = JSON.parse(res.body)
assert.equal(payload.ok, true)
assert.equal(payload.state.provider, 'openai-codex')
assert.equal(payload.state.credential.configured, false)
assert.equal(payload.state.attempt, null)
console.log(`state: provider=${payload.state.provider} configured=${payload.state.credential.configured}`)

const usageRoute = routes.find(route => route.path === '/chatgpt-login/usage')
const usageRes = {
  statusCode: 0,
  headers: {},
  body: '',
  setHeader(name, value) { this.headers[name.toLowerCase()] = value },
  end(chunk) { this.body = chunk === undefined ? '' : String(chunk) },
}
await usageRoute.handler({ method: 'GET' }, usageRes, { principal: { kind: 'owner' } })
assert.equal(usageRes.statusCode, 200)
const usagePayload = JSON.parse(usageRes.body)
assert.equal(usagePayload.ok, true)
assert.equal(usagePayload.usage.status, 'signed-out')
console.log(`usage: status=${usagePayload.usage.status}`)
