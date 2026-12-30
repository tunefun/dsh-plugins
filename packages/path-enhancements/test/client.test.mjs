import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const bundle = readFileSync(join(root, 'lib/client.js'), 'utf8')
let definition
vm.runInNewContext(bundle, {
  window: { __ModuleLoader__: { load(value) { definition = value } } },
  console,
})
const client = definition.factory(() => {
  throw new Error('unexpected shared module request')
})

function setup(cwd) {
  const calls = []
  const sidebar = {
    openResource(address, options) { calls.push(['openResource', address, options]) },
    openResourceIn(sessionId, address, options) { calls.push(['openResourceIn', sessionId, address, options]) },
    openTab(kind, options) { calls.push(['openTab', kind, options]); return 'tab' },
    openTabIn(sessionId, kind, options) { calls.push(['openTabIn', sessionId, kind, options]); return 'tab' },
    mounted: { getSnapshot: () => 'session-1' },
  }
  const sessions = {
    binding(sessionId) {
      return sessionId === 'session-1'
        ? { session: { workingDirectory: () => cwd } }
        : undefined
    },
    list: { getSnapshot: () => ({ byId: {} }) },
  }
  let dispose
  client.apply({
    sidebarRight: sidebar,
    sessions,
    effect(fn) {
      dispose = fn()
      return dispose
    },
  })
  return { sidebar, calls, dispose }
}

test('the client module declares its services and wraps the sidebar', () => {
  assert.equal(definition.id, '@tunefun/dsh-path-enhancements')
  assert.deepEqual(Array.from(client.inject), ['sidebarRight', 'sessions'])
  assert.equal(typeof client.apply, 'function')
})

test('client normalizes Windows file addresses and Files-page paths, and restores on dispose', () => {
  const { sidebar, calls, dispose } = setup('D:\\Projects\\app')
  const address = 'dsh-resource://file/session/session-1//D:/Projects/app/src?host=h1'
  sidebar.openResource(address, { params: { line: 3 } })
  assert.deepEqual(calls[0], [
    'openResource',
    'dsh-resource://file/session/session-1/D:/Projects/app/src?host=h1',
    { params: { line: 3 } },
  ])
  sidebar.openTab('files', { params: { path: '/D:/Projects/app/src', replaceTab: 't1' }, paneId: 'p' })
  assert.equal(calls[1][2].params.path, 'D:/Projects/app/src')
  assert.equal(calls[1][2].params.replaceTab, 't1')
  assert.equal(calls[1][2].paneId, 'p')
  sidebar.openTab('browser', { params: { path: '/D:/Projects/app/src' } })
  assert.equal(calls[2][2].params.path, '/D:/Projects/app/src')
  dispose()
  sidebar.openResource(address)
  assert.equal(calls[3][1], address)
})

test('client leaves POSIX sessions alone', () => {
  const { sidebar, calls } = setup('/home/user/app')
  const address = 'dsh-resource://file/session/session-1//D:/Projects/app/src'
  sidebar.openResource(address)
  assert.equal(calls[0][1], address)
  sidebar.openTab('files', { params: { path: '/D:/Projects/app/src' } })
  assert.equal(calls[1][2].params.path, '/D:/Projects/app/src')
})

test('client normalizes openResourceIn and openTabIn for a Windows session', () => {
  const { sidebar, calls } = setup('D:\\Projects\\app')
  sidebar.openResourceIn('session-1', 'dsh-resource://file/session/session-1//D:/Projects/app/x.txt')
  assert.equal(calls[0][2], 'dsh-resource://file/session/session-1/D:/Projects/app/x.txt')
  sidebar.openTabIn('session-1', 'files', { params: { path: '/D:/Projects/app' } })
  assert.equal(calls[1][3].params.path, 'D:/Projects/app')
})
