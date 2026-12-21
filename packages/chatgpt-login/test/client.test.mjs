import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const bundlePath = fileURLToPath(new URL('../lib/client.js', import.meta.url))

test('built client bundle loads and registers the provider-card occupant', () => {
  let definition
  const sandbox = {
    window: { __ModuleLoader__: { load(value) { definition = value } } },
    console,
    setTimeout,
    clearTimeout,
  }
  vm.runInNewContext(readFileSync(bundlePath, 'utf8'), sandbox)
  assert.ok(definition, 'the module loader receives one definition')
  assert.equal(definition.id, '@tunefun/dsh-chatgpt-login')
  assert.equal(typeof definition.factory, 'function')

  const exports = definition.factory((id) => {
    if (id === 'react') return {}
    if (id === 'react/jsx-runtime') return {}
    throw new Error(`unexpected shared module request: ${id}`)
  })
  assert.equal(typeof exports.apply, 'function')
  assert.deepEqual(Array.from(exports.inject), ['slots', 'locale'])

  const registrations = []
  const injectedSlots = []
  const dictionaries = {}
  let localeRegistration
  const ctx = {
    effect(fn) { return fn() },
    locale: {
      register(ns, localeOrDicts, dict) {
        localeRegistration = ns
        if (typeof localeOrDicts === 'string') dictionaries[localeOrDicts] = dict
        else Object.assign(dictionaries, localeOrDicts)
        return () => {}
      },
    },
    slots: {
      inject(slot, callback) {
        injectedSlots.push(slot)
        return callback()
      },
      register(options, component) {
        registrations.push({ options, component })
        return () => {}
      },
    },
  }
  exports.apply(ctx)

  assert.equal(localeRegistration, 'chatgpt-login')
  assert.equal(typeof dictionaries.en.signIn, 'string')
  assert.equal(typeof dictionaries.zh.signIn, 'string')
  assert.equal(typeof dictionaries.en.usageTitle, 'string')
  assert.equal(typeof dictionaries.zh.usageTitle, 'string')
  assert.equal(Object.keys(dictionaries.en).length, Object.keys(dictionaries.zh).length)
  assert.deepEqual(injectedSlots, ['settings.models.provider-card', 'sidebar.footer.action'])
  assert.equal(registrations.length, 2)
  const provider = registrations.find(entry => entry.options.name === 'settings.models.provider-card')
  const sidebar = registrations.find(entry => entry.options.name === 'sidebar.footer.action')
  assert.ok(provider)
  assert.equal(provider.options.key, 'llm-pi-ai')
  assert.equal(provider.options.locale, 'chatgpt-login')
  assert.equal(typeof provider.component, 'function')
  assert.ok(sidebar)
  assert.equal(sidebar.options.id, '@tunefun/dsh-chatgpt-login/sidebar-usage')
  assert.equal(sidebar.options.locale, 'chatgpt-login')
  assert.equal(typeof sidebar.component, 'function')

  // The extension is rendered for every pi-ai provider card; other providers
  // must get nothing from this plugin.
  const ignored = provider.component({ provider: { provider: 'anthropic' }, t: () => '' })
  assert.equal(ignored, null)
})

test('every literal tfl- class in the TSX is defined by the stylesheet', () => {
  const jsx = readFileSync(new URL('../src/client/index.tsx', import.meta.url), 'utf8')
  const css = readFileSync(new URL('../src/client/index.css', import.meta.url), 'utf8')
  const literals = new Set()
  for (const match of jsx.matchAll(/className="([^"]+)"/g)) {
    for (const name of match[1].split(/\s+/)) if (name.startsWith('tfl-')) literals.add(name)
  }
  for (const match of jsx.matchAll(/className=\{`([^`]+)`\}/g)) {
    for (const name of match[1].match(/tfl-[a-z-]+/g) ?? []) literals.add(name)
  }
  // Dynamic class fragments are spelled as complete names in the JSX too.
  for (const name of ['tfl-dot-on', 'tfl-dot-busy']) literals.add(name)
  const defined = new Set([...css.matchAll(/\.(tfl-[a-z-]+)/g)].map(match => match[1]))
  for (const name of literals) assert.ok(defined.has(name), `.${name} is defined in index.css`)
})
