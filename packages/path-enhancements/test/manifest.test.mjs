import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

test('the manifest declares a bundle with Host and Client halves', () => {
  assert.equal(manifest.name, '@tunefun/dsh-path-enhancements')
  assert.equal(manifest.version, '0.2.0')
  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(manifest.exports['.'], './index.js')
  assert.equal(manifest.exports['./client'], './lib/client.js')
  assert.equal(manifest.exports['./icon'], './icon.svg')
  assert.equal(manifest.exports['./package.json'], './package.json')
  assert.equal(manifest.dsh.client.platform, 'web')
  assert.equal(manifest.dsh.client.immediately, true)
  assert.ok(manifest.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-sidebar-right'))
  assert.ok(manifest.dsh.client.inject.includes('@deepseek-ai/dsh-api-session-controller'))
  assert.ok(manifest.files.includes('lib/index.js'))
  assert.ok(manifest.files.includes('lib/client.js'))
  assert.ok(manifest.files.includes('cordis.patch.yml'))
  assert.ok(manifest.files.includes('locale/*.json'))
  assert.ok(manifest.files.includes('icon.svg'))
})

test('the bundle patch only inserts this plugin', () => {
  const patch = readFileSync(join(root, 'cordis.patch.yml'), 'utf8')
  assert.match(patch, /- insert:\n\s+- id: path-enhancements\n\s+name: '@tunefun\/dsh-path-enhancements'/)
  assert.doesNotMatch(patch, /disabled:/)
  assert.doesNotMatch(patch, /fs-sandbox/)
})

test('the package root exposes the plugin', async () => {
  const entry = await import('../index.js')
  assert.equal(typeof entry.apply, 'function')
  assert.deepEqual(entry.inject, ['fs'])
  assert.equal(entry.name, 'path-enhancements')
})

test('localized display metadata and the icon exist', () => {
  const en = JSON.parse(readFileSync(join(root, 'locale/en.json'), 'utf8'))
  const zh = JSON.parse(readFileSync(join(root, 'locale/zh.json'), 'utf8'))
  assert.equal(en.meta.title, 'Path enhancements')
  assert.equal(zh.meta.title, '路径增强')
  assert.match(en.meta.description, /\/D:\/Projects\/app\.py/)
  assert.match(zh.meta.description, /\/D:\/Projects\/app\.py/)
  assert.equal(en.meta.detail, undefined)
  assert.equal(zh.meta.detail, undefined)
  assert.ok(existsSync(join(root, 'icon.svg')))
  assert.match(readFileSync(join(root, 'icon.svg'), 'utf8'), /viewBox="0 0 36 36"/)
})
