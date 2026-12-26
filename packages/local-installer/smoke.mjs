/**
 * Smoke-check the built plugin outside the app.
 *
 * Host: import the built ESM bundle and exercise its owner-only list route
 * against a real temporary profile directory.
 * Client: evaluate the built browser bundle under the shell's module-loader
 * facade, apply its plugin object to recording services, then render the
 * registered tab with react-dom/server.
 *
 * Usage: node smoke.mjs
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath, pathToFileURL } from 'node:url'
import vm from 'node:vm'

const root = dirname(fileURLToPath(import.meta.url))
const PACKAGE = '@tunefun/dsh-local-installer'
const NS = 'tunefun.localInstaller'
const hostPath = join(root, 'lib/index.js')
const clientPath = join(root, 'lib/client.js')
for (const path of [hostPath, clientPath]) {
  if (!existsSync(path)) throw new Error(`smoke: ${path} is missing — run \`pnpm run build\` first`)
}

// --- Host -----------------------------------------------------------------
const host = await import(pathToFileURL(hostPath).href)
assert.equal(typeof host.apply, 'function')
assert.deepEqual(Array.from(host.inject), ['webServer', 'profileContext'])

const dir = await mkdtemp(join(tmpdir(), 'dsh-local-installer-smoke-'))
try {
  await writeFile(join(dir, 'package.json'), JSON.stringify({ dependencies: {} }))
  const origin = 'http://127.0.0.1:53583'
  let route
  let effects = 0
  host.apply({
    profileContext: { dir },
    webServer: { getOrigin: () => origin, register(value) { route = value; return () => {} } },
    effect(fn) { effects++; return fn() },
  })
  assert.equal(effects, 1)
  assert.equal(route.kind, 'exact')
  assert.equal(route.path, '/tunefun-local-installer')
  assert.equal(route.auth, 'required')

  const req = Object.assign(Readable.from([]), {
    method: 'POST',
    socket: {},
    headers: { host: '127.0.0.1:53583', origin, 'x-tunefun-action': 'list' },
  })
  const res = { writeHead(status) { this.status = status }, end(value) { this.data = JSON.parse(value) } }
  await route.handler(req, res, { principal: { kind: 'owner' } })
  assert.equal(res.status, 200)
  assert.deepEqual(res.data, {
    dir: join(dir, 'tunefun-local-installer', 'archives'),
    local: [],
    archives: [],
  })
} finally {
  await rm(dir, { recursive: true, force: true })
}

// --- Client ---------------------------------------------------------------
let definition
const styleTags = []
const document = {
  querySelector(selector) {
    assert.equal(selector, `style[data-plugin-css="${PACKAGE}/index.css"]`)
    return null
  },
  createElement(tag) {
    const element = {
      tag,
      attrs: {},
      textContent: '',
      setAttribute(key, value) { this.attrs[key] = value },
    }
    styleTags.push(element)
    return element
  },
  head: { appendChild() {} },
}
const sandbox = {
  window: { __ModuleLoader__: { load(value) { definition = value } } },
  document,
  console,
  setTimeout,
  clearTimeout,
}
vm.runInNewContext(readFileSync(clientPath, 'utf8'), sandbox)
assert.equal(definition.id, PACKAGE)
assert.equal(typeof definition.factory, 'function')

const sharedRequire = createRequire(fileURLToPath(new URL('./package.json', import.meta.url)))
const client = definition.factory(id => {
  if (id === 'react' || id === 'react/jsx-runtime' || id === 'react-dom') return sharedRequire(id)
  throw new Error(`smoke: unexpected shared module request: ${id}`)
})
assert.equal(typeof client.apply, 'function')
assert.deepEqual(Array.from(client.inject), ['slots', 'locale'])
assert.equal(styleTags.length, 1)
assert.equal(styleTags[0].attrs['data-plugin-css'], `${PACKAGE}/index.css`)
assert.match(styleTags[0].textContent, /\.tf-local\{/)

const locales = {}
let slotOptions
let Tab
client.apply({
  effect(fn) {
    const dispose = fn()
    assert.equal(typeof dispose, 'function')
    return dispose
  },
  locale: {
    register(ns, dicts) {
      locales[ns] = dicts
      return () => {}
    },
    bind(ns) { return key => locales[ns].en[key] ?? key },
  },
  slots: {
    inject(slot, register) {
      assert.equal(slot, 'plugins.tab')
      return register()
    },
    register(options, component) {
      slotOptions = options
      Tab = component
      return () => {}
    },
  },
})
assert.equal(slotOptions.name, 'plugins.tab')
assert.equal(slotOptions.id, 'tunefun-local-installer')
assert.equal(slotOptions.locale, NS)
assert.equal(slotOptions.label(), 'Local install')
assert.equal(locales[NS].zh.tab, '本地安装')
assert.equal(typeof Tab, 'function')

const { renderToStaticMarkup } = sharedRequire('react-dom/server')
const { createElement } = sharedRequire('react')
const markup = renderToStaticMarkup(createElement(Tab, {
  t: key => locales[NS].en[key] ?? key,
  install() {},
}))
assert.match(markup, /class="tf-local"/)
assert.match(markup, /DSH records|DSH 会记录/)
assert.match(markup, /type="file"/)
assert.match(markup, /Archived versions/)
console.log(`smoke ok: host route registered; client bundle ${readFileSync(clientPath).length} bytes; SSR ${markup.length} chars`)
