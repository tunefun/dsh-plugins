import assert from 'node:assert/strict'
import test from 'node:test'

const { apply, inject, name, normalizePath } = await import('../lib/index.js')
const ORIGINAL = Symbol.for('cordis.original')

function fakeService() {
  const original = {
    resolve: async path => ['resolve', path],
    lstat: async path => ['lstat', path],
    processPathFromHostPath: path => ['host', path],
  }
  const service = {
    resolve: original.resolve,
    lstat: original.lstat,
    processPathFromHostPath: original.processPathFromHostPath,
  }
  return { service, original }
}

function applyTo(fs) {
  let dispose
  apply({
    fs,
    effect(fn) {
      dispose = fn()
      return dispose
    },
  })
  return dispose
}

test('normalizes leading separators before a Windows drive', () => {
  assert.equal(normalizePath('/D:/Projects/app.py', 'win32'), 'D:/Projects/app.py')
  assert.equal(normalizePath('/d:\\Projects\\app.py', 'win32'), 'd:\\Projects\\app.py')
  assert.equal(normalizePath('//D:/Projects/app.py', 'win32'), 'D:/Projects/app.py')
  assert.equal(normalizePath('\\D:\\Projects\\app.py', 'win32'), 'D:\\Projects\\app.py')
  assert.equal(normalizePath('/D:/', 'win32'), 'D:/')
})

test('leaves other paths unchanged on Windows', () => {
  for (const path of [
    'D:/Projects/app.py',
    'D:\\Projects\\app.py',
    '/home/user/app.py',
    'relative/path/app.py',
    '//server/share/app.py',
    '\\\\?\\D:\\Projects\\app.py',
    '/D:',
    'C:relative',
    'memfabric_transfer_engine.py',
  ]) {
    assert.equal(normalizePath(path, 'win32'), path)
  }
})

test('leaves /D:/... alone on non-Windows platforms', () => {
  for (const platform of ['linux', 'darwin']) {
    assert.equal(normalizePath('/D:/Projects/app.py', platform), '/D:/Projects/app.py')
  }
})

test('the plugin declares only the filesystem dependency', () => {
  assert.equal(name, 'path-enhancements')
  assert.deepEqual(inject, ['fs'])
})

test('apply wraps the live fs service and disposal restores the original methods', async () => {
  const { service, original } = fakeService()
  const dispose = applyTo(service)
  assert.notEqual(service.resolve, original.resolve)
  const expected = process.platform === 'win32' ? 'D:/Projects/app.py' : '/D:/Projects/app.py'
  assert.deepEqual(await service.resolve('/D:/Projects/app.py'), ['resolve', expected])
  assert.deepEqual(await service.lstat('/D:/Projects/app.py'), ['lstat', expected])
  assert.deepEqual(service.processPathFromHostPath('/D:/Projects/app.py'), ['host', expected])
  dispose()
  assert.equal(service.resolve, original.resolve)
  assert.equal(service.lstat, original.lstat)
  assert.equal(service.processPathFromHostPath, original.processPathFromHostPath)
  assert.deepEqual(await service.resolve('/D:/Projects/app.py'), ['resolve', '/D:/Projects/app.py'])
})

test('apply unwraps the Cordis traceable proxy before patching', async () => {
  const { service, original } = fakeService()
  const proxy = { [ORIGINAL]: service }
  const dispose = applyTo(proxy)
  assert.notEqual(service.resolve, original.resolve)
  const expected = process.platform === 'win32' ? 'D:/Projects/app.py' : '/D:/Projects/app.py'
  assert.deepEqual(await service.resolve('/D:/Projects/app.py'), ['resolve', expected])
  dispose()
  assert.equal(service.resolve, original.resolve)
})

test('wrapped methods keep the service as their `this`', async () => {
  const service = {
    prefix: 'service:',
    async resolve(path) { return this.prefix + path },
    lstat: async () => undefined,
    processPathFromHostPath: path => path,
  }
  applyTo(service)
  const expected = process.platform === 'win32' ? 'D:/Projects/app.py' : '/D:/Projects/app.py'
  assert.equal(await service.resolve('/D:/Projects/app.py'), `service:${expected}`)
})
