import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

test('the host bundle exports the Loader entry points', async () => {
  const host = await import('../lib/index.js')
  assert.equal(typeof host.apply, 'function')
  assert.deepEqual(host.inject, ['settings', 'llm'])
})

test('the client bundle registers its loader factory and exports the footer component', async () => {
  const source = await readFile(new URL('../lib/client.js', import.meta.url), 'utf8')
  let registration
  const savedWindow = globalThis.window
  globalThis.window = { __ModuleLoader__: { load: (value) => { registration = value } } }
  try {
    new Function(source)()
  } finally {
    if (savedWindow === undefined) delete globalThis.window
    else globalThis.window = savedWindow
  }
  assert.equal(registration?.id, '@tunefun/dsh-custom-model-metadata-enrich')
  assert.equal(typeof registration?.factory, 'function')

  const React = {
    useCallback: fn => fn,
    useEffect: () => {},
    useId: () => ':r0:',
    useMemo: fn => fn(),
    useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}],
  }
  const client = registration.factory((name) => {
    if (name === 'react') return React
    if (name === 'react/jsx-runtime') return { jsx: () => null, jsxs: () => null, Fragment: Symbol('fragment') }
    throw new Error(`unexpected client module request: ${name}`)
  })
  assert.deepEqual(client.inject, ['slots', 'locale', 'remote'])
  assert.equal(typeof client.apply, 'function')
  assert.equal(typeof client.ProviderMetadataPanel, 'function')
})
