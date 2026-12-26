import test from 'node:test'
import { createHash, randomBytes } from 'node:crypto'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, readFile, mkdir, rm, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { Readable } from 'node:stream'
import { create } from 'tar'
import { Archive, apply } from '../lib/index.js'

const name = '@example/plugin'
async function setup(t) {
  const prefix = join(tmpdir(), 'dsh-installer-test-')
  const dir = await mkdtemp(prefix)
  t.after(async () => {
    assert.ok(dir.startsWith(prefix) && dir.length === prefix.length + 6)
    await rm(dir, { recursive: true })
  })
  const saveDependencies = dependencies => writeFile(join(dir, 'package.json'), JSON.stringify({ dependencies }))
  await saveDependencies({ [name]: 'file:original.tar.gz', other: '1.0.0' })
  await mkdir(join(dir, 'package'))
  const original = join(dir, 'original.tar.gz')
  async function pack(version) {
    await writeFile(join(dir, 'package/package.json'), JSON.stringify({ name, version, dsh: { bundle: { patch: './patch.yml' } } }))
    await create({ cwd: dir, file: original, gzip: true }, ['package/package.json'])
    return readFile(original)
  }
  const bytes = await pack('1.0.0')
  return { dir, bytes, original, pack, saveDependencies, archive: new Archive(dir) }
}

test('migration, deduplication, relative reference and removing the original', async t => {
  const { archive, original, bytes, saveDependencies, dir } = await setup(t)
  assert.deepEqual((await archive.list()).local, [{ name, path: original }])
  const { id } = await archive.migrate(name)
  assert.equal((await archive.save(bytes)).id, id)
  assert.equal((await archive.list()).archives.length, 1)
  const { path } = await archive.check(id)
  assert.equal(path, join(archive.dir, 'original.tar.gz'))
  await saveDependencies({ [name]: 'file:' + relative(dir, path).replaceAll('\\', '/') })
  await unlink(original)
  assert.equal((await archive.list()).archives[0].active, true)
  assert.deepEqual(await readFile(path), bytes)
  await assert.rejects(archive.remove(id), /inUse/)
})

test('same filenames never overwrite other versions, even when referenced files are missing', async t => {
  const { archive, bytes, pack, saveDependencies } = await setup(t)
  const file = '我的 插件.tar.gz'
  const first = await archive.save(bytes, name, file)
  assert.equal(first.file, file)
  const { path } = await archive.check(first.id)
  await saveDependencies({ [name]: 'file:' + path })
  const second = await archive.save(await pack('2.0.0'), name, file)
  assert.equal(second.file, `我的 插件-${second.id.slice(0, 8)}.tar.gz`)
  assert.deepEqual(await readFile(path), bytes)
  await unlink(path)
  assert.notEqual((await archive.save(await pack('3.0.0'), name, file)).file, file)
  assert.equal((await archive.save(bytes, name, 'another.tgz')).file, file)
  assert.deepEqual(await readFile(path), bytes)
})

test('legacy hash paths remain referenced and protected without rewriting them', async t => {
  const { archive, bytes, saveDependencies } = await setup(t)
  const id = createHash('sha256').update(bytes).digest('hex') + '.tgz'
  await mkdir(archive.dir, { recursive: true })
  const path = join(archive.dir, id)
  await writeFile(path, bytes)
  await saveDependencies({ [name]: 'file:' + path })
  const snapshot = await archive.list()
  assert.equal(snapshot.archives[0].active, true)
  assert.equal(snapshot.archives[0].path, path)
  assert.equal((await archive.save(bytes, name, 'my-plugin.tgz')).file, id)
  await assert.rejects(archive.remove(id), /inUse/)
})

test('unsafe names fall back to package and version, invalid index cannot escape archive', async t => {
  const { archive, bytes } = await setup(t)
  const row = await archive.save(bytes, name, '../outside.tgz')
  assert.equal(row.file, 'example-plugin-1.0.0.tgz')
  await writeFile(archive.index, JSON.stringify({ [row.id]: '../outside.tgz' }))
  await assert.rejects(archive.remove(row.id), /corrupt/)
})

test('versions coexist and only unreferenced copies can be removed', async t => {
  const { archive, bytes, pack, saveDependencies } = await setup(t)
  const first = await archive.save(bytes)
  const second = await archive.save(await pack('2.0.0'))
  assert.notEqual(first.id, second.id)
  await saveDependencies({ [name]: 'file:' + (await archive.check(second.id)).path })
  await archive.remove(first.id)
  assert.equal((await archive.list()).archives[0].version, '2.0.0')
  await assert.rejects(archive.remove(second.id), /inUse/)
})

test('prune removes superseded archives of the installed package only', async t => {
  const { archive, bytes, pack, saveDependencies, dir } = await setup(t)
  const first = await archive.save(bytes, name, 'plugin-1.tgz')
  const second = await archive.save(await pack('2.0.0'), name, 'plugin-2.tgz')
  const third = await archive.save(await pack('3.0.0'), name, 'plugin-3.tgz')
  const otherDir = join(dir, 'other')
  await mkdir(join(otherDir, 'package'), { recursive: true })
  await writeFile(join(otherDir, 'package/package.json'), JSON.stringify({ name: '@example/other', version: '1.0.0', dsh: { bundle: { patch: './patch.yml' } } }))
  await create({ cwd: otherDir, file: join(dir, 'other.tgz'), gzip: true }, ['package/package.json'])
  const other = await archive.save(await readFile(join(dir, 'other.tgz')), '@example/other', 'other.tgz')
  await saveDependencies({ [name]: 'file:' + (await archive.check(second.id)).path })

  const result = await archive.prune(second.id)
  assert.deepEqual([...result.removed].sort(), [first.id, third.id].sort())
  assert.deepEqual(result.failed, [])
  const remaining = await archive.list()
  assert.deepEqual(remaining.archives.map(row => row.id).sort(), [second.id, other.id].sort())
  assert.equal(remaining.archives.find(row => row.id === second.id).active, true)
  assert.equal(remaining.archives.find(row => row.id === other.id).active, false)

  // A copy that has not become active is never used as the cleanup target.
  const fourth = await archive.save(await pack('4.0.0'), name, 'plugin-4.tgz')
  assert.deepEqual(await archive.prune(fourth.id), { removed: [], failed: [] })
  assert.ok((await archive.list()).archives.some(row => row.id === fourth.id))
})

test('corruption, loss and recovery', async t => {
  const { archive, bytes, saveDependencies } = await setup(t)
  const { id } = await archive.save(bytes)
  const { path } = await archive.check(id)
  await saveDependencies({ [name]: 'file:' + path })
  await writeFile(path, 'broken')
  await assert.rejects(archive.check(id), /corrupt/)
  assert.equal((await archive.list()).archives[0].error, 'corrupt')
  await unlink(path)
  assert.equal((await archive.list()).archives[0].error, 'missing')
  await archive.save(bytes)
  assert.equal((await archive.check(id)).name, name)
})

test('reject arbitrary paths, bad data and mismatched migrations', async t => {
  const { archive, bytes } = await setup(t)
  await assert.rejects(archive.remove('../original.tar.gz'), /invalid/)
  await assert.rejects(archive.check('../package.json'), /invalid/)
  await assert.rejects(archive.migrate('other'), /changed/)
  await assert.rejects(archive.save(bytes, 'wrong'), /mismatch/)
  await assert.rejects(archive.save(Buffer.from('bad')), /invalid/)
  assert.deepEqual((await archive.list()).archives, [])
})

test('no artificial compressed or unpacked size limits', async t => {
  const { dir, archive } = await setup(t)
  const payload = join(dir, 'package/payload.bin')
  await writeFile(payload, randomBytes(33 * 1024 * 1024))
  const compressed = join(dir, 'large.tgz')
  await create({ cwd: dir, file: compressed, gzip: true }, ['package/package.json', 'package/payload.bin'])
  const bytes = await readFile(compressed)
  assert.ok(bytes.length > 32 * 1024 * 1024)
  const saved = await archive.save(bytes, name, 'large.tgz')
  assert.equal(saved.file, 'large.tgz')
  assert.equal((await readFile((await archive.check(saved.id)).path)).length, bytes.length)
  await writeFile(payload, Buffer.alloc(129 * 1024 * 1024))
  const unpacked = join(dir, 'unpacked.tgz')
  await create({ cwd: dir, file: unpacked, gzip: true }, ['package/package.json', 'package/payload.bin'])
  const savedLarge = await archive.save(await readFile(unpacked), name, 'unpacked.tgz')
  assert.equal((await archive.check(savedLarge.id)).name, name)
})

test('HTTP requires an authenticated same-origin owner, never installs directly', async t => {
  const { dir, bytes } = await setup(t)
  let route
  const appOrigin = 'http://127.0.0.1:53583'
  apply({ profileContext: { dir }, webServer: { getOrigin: () => appOrigin, register(r) { route = r } }, effect: fn => fn() })
  assert.equal(route.auth, 'required')
  async function call(action, kind, site, origin, method = 'POST') {
    const req = Object.assign(Readable.from([bytes]), { method, socket: {}, headers: { host: '127.0.0.1:53583', origin, 'x-tunefun-action': action, 'sec-fetch-site': site, 'x-tunefun-filename': encodeURIComponent('插件 1.tgz') } })
    const res = { writeHead(status) { this.status = status }, end(value) { this.data = JSON.parse(value) } }
    await route.handler(req, res, { principal: { kind } })
    return res
  }
  assert.equal((await call('upload', 'guest', 'same-origin')).status, 403)
  assert.equal((await call('upload', 'guest')).data.error, 'denied')
  assert.equal((await call('upload', 'owner', undefined, 'https://example.org')).data.error, 'originDenied')
  assert.equal((await call(undefined, 'owner')).status, 403)
  assert.equal((await call('upload', 'owner', undefined, appOrigin, 'OPTIONS')).status, 405)
  assert.equal((await call('list', 'owner', undefined, appOrigin)).status, 200)
  assert.equal((await call('list', 'owner')).status, 200)
  assert.equal((await call('upload', 'owner', 'cross-site')).status, 403)
  assert.equal((await call('install', 'owner', 'same-origin')).status, 400)
  const uploaded = await call('upload', 'owner', 'same-origin')
  assert.equal(uploaded.data.name, name)
  assert.equal(uploaded.data.file, '插件 1.tgz')
  const snapshot = (await call('list', 'owner', 'same-origin')).data
  // Selecting the same version as an existing file: dependency must still allow preview.
  assert.equal(snapshot.local[0].name, name)
  assert.equal(snapshot.archives[0].id, uploaded.data.id)
  assert.equal(snapshot.archives[0].active, false)
  assert.deepEqual((await call('upload', 'owner', 'same-origin')).data, uploaded.data)
  assert.deepEqual((await call('upload', 'owner')).data, uploaded.data)
})
