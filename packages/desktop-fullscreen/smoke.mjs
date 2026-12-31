import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { setImmediate } from 'node:timers/promises'

const manifest = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
const source = readFileSync(new URL(manifest.exports['./client'], import.meta.url), 'utf8')

function setup(desktop = true) {
  const window = new EventTarget()
  const document = new EventTarget()
  const styles = new Set()
  document.head = { append: node => styles.add(node) }
  document.createElement = tag => {
    assert.equal(tag, 'style')
    return { remove() { styles.delete(this) } }
  }
  const stack = []
  const change = () => {
    document.fullscreenElement = stack.at(-1) ?? null
    document.dispatchEvent(new Event('fullscreenchange'))
  }
  const root = document.documentElement = {
    hasAttribute: key => desktop && key === 'data-windows-titlebar',
    matches: selector => selector === ':fullscreen' && stack.includes(root),
    async requestFullscreen() { await setImmediate(); stack.push(root); change() },
  }
  document.fullscreenEnabled = true
  document.exitFullscreen = async () => { stack.pop(); change() }
  let dispose
  window.__ModuleLoader__ = { load({ id, factory }) {
    assert.equal(id, manifest.name)
    factory().apply({ effect(start) { dispose = start() } })
  } }
  runInNewContext(source, { window, document, console })
  function press(fields) {
    const event = Object.assign(new Event('keydown', { cancelable: true }), { key: 'F11' }, fields)
    window.dispatchEvent(event)
    return event.defaultPrevented
  }
  return { stack, root, press, dispose, change, styles, exit: document.exitFullscreen }
}

test('browser, modified keys and long presses', async () => {
  assert.equal(setup(false).press(), false)
  const s = setup()
  for (const key of ['altKey', 'metaKey', 'ctrlKey', 'shiftKey', 'isComposing']) {
    assert.equal(s.press({ [key]: true }), false)
  }
  s.press({ repeat: true })
  await setImmediate()
  assert.equal(s.stack.length, 0)
})

test('F11 toggles once, preserves nested previews and recovers from external exits', async () => {
  const s = setup()
  s.press(); s.press()
  await setImmediate()
  assert.deepEqual(s.stack, [s.root])
  s.stack.push('preview'); s.change()
  assert.equal(s.press(), false)
  await s.exit()
  s.press(); await setImmediate()
  assert.equal(s.stack.length, 0)
  s.press(); await setImmediate(); await s.exit()
  s.press(); await setImmediate()
  assert.deepEqual(s.stack, [s.root])
  s.dispose()
  assert.equal(s.stack.length, 0)
  assert.equal(s.press(), false)
})

test('disposal during entry restores windowed mode', async () => {
  const s = setup()
  s.press(); s.dispose(); await setImmediate()
  assert.equal(s.stack.length, 0)
  assert.equal(s.styles.size, 0)
})

test('caption override follows workspace fullscreen and is removed on exit or disposal', async () => {
  const s = setup()
  assert.equal(s.styles.size, 0)
  s.press(); await setImmediate()
  const [sheet] = s.styles
  assert.match(sheet.textContent, /--dsh-windows-titlebar-height: 0px !important/)
  assert.match(sheet.textContent, /--dsh-frame-leading-clearance: 84px/)
  s.stack.push('preview'); s.change(); await s.exit()
  assert.ok(s.styles.has(sheet))
  await s.exit()
  assert.equal(s.styles.size, 0)
  s.press(); await setImmediate(); s.dispose()
  assert.equal(s.styles.size, 0)
})
