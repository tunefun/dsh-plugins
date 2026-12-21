import test from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../index.js'

const KEY = 'llm-pi-ai/openai-codex'
const FLOW = { id: 'oauth', label: 'OpenAI (ChatGPT Plus/Pro)' }
const SELECT_PROMPT = {
  kind: 'select',
  message: 'Select OpenAI Codex login method:',
  options: [
    { id: 'browser', label: 'Browser login (default)' },
    { id: 'device_code', label: 'Device code login (headless)' },
  ],
}

function makeResponse() {
  return {
    statusCode: 200,
    headers: {},
    body: '',
    setHeader(name, value) { this.headers[name.toLowerCase()] = value },
    end(chunk) { this.body = chunk === undefined ? '' : String(chunk) },
  }
}

/**
 * A host context with a scripted authorization flow. The script receives the
 * same interaction object a real AuthorizationFlow receives.
 */
function makeHarness(script) {
  const routes = new Map()
  const disposers = []
  let record
  let active = null
  let flowAvailable = true

  const authorization = {
    describe(key) {
      if (!flowAvailable || key !== KEY) return undefined
      return { key, label: 'OpenAI Codex', methods: [FLOW], inFlight: active !== null }
    },
    cancel(key) {
      if (key === KEY && active !== null) active.cancel()
    },
    begin(request) {
      assert.equal(request.key, KEY)
      assert.equal(request.method, 'oauth')
      const inner = new AbortController()
      const outer = request.signal
      const onOuter = () => inner.abort()
      if (outer) {
        if (outer.aborted) inner.abort()
        else outer.addEventListener('abort', onOuter, { once: true })
      }
      const cancel = () => inner.abort()
      active = { cancel }
      const abortOutcome = new Promise(resolve => {
        if (inner.signal.aborted) resolve({ status: 'cancelled' })
        else inner.signal.addEventListener('abort', () => resolve({ status: 'cancelled' }), { once: true })
      })
      const workflow = (async () => {
        try {
          return await script(request.interaction, inner.signal)
        } catch (error) {
          if (inner.signal.aborted) return { status: 'cancelled' }
          throw error
        }
      })()
      return Promise.race([workflow, abortOutcome]).finally(() => {
        if (outer) outer.removeEventListener('abort', onOuter)
        active = null
      })
    },
  }

  const ctx = {
    logger: { warn() {}, debug() {}, info() {} },
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
      return dispose
    },
    webServer: {
      register(route) {
        routes.set(route.path, route)
        return () => routes.delete(route.path)
      },
    },
    credentials: {
      async describeRecord(key) {
        assert.equal(key, KEY)
        return record === undefined
          ? { configured: false, writable: true }
          : { configured: true, kind: record.kind, writable: true }
      },
      async readRecord(key) {
        assert.equal(key, KEY)
        return record
      },
      async deleteRecord(key) {
        assert.equal(key, KEY)
        record = undefined
      },
    },
    llm: {
      listProviders() { return [{ id: 'openai-codex', name: 'OpenAI Codex' }] },
    },
    authorization,
  }

  apply(ctx)

  async function call(method, suffix, body, options = {}) {
    const route = routes.get(`/chatgpt-login/${suffix}`)
    assert.ok(route, `route ${suffix} registered`)
    assert.equal(route.auth, 'required')
    const req = {
      method,
      async *[Symbol.asyncIterator]() {
        if (body !== undefined) yield Buffer.from(JSON.stringify(body))
      },
    }
    const res = makeResponse()
    const peer = options.owner === false ? { principal: { kind: 'guest' } } : { principal: { kind: 'owner' } }
    await route.handler(req, res, peer)
    return {
      status: res.statusCode,
      headers: res.headers,
      body: res.body.length > 0 ? JSON.parse(res.body) : undefined,
    }
  }

  return {
    call,
    state: async () => (await call('GET', 'state')).body.state,
    setRecord(value) { record = value },
    setFlowAvailable(value) { flowAvailable = value },
    get record() { return record },
    dispose() { for (const dispose of disposers.splice(0)) dispose() },
  }
}

const tick = () => new Promise(resolve => setImmediate(resolve))

test('reports signed-out state and the registered OpenAI Codex flow', async () => {
  const harness = makeHarness(async () => ({ status: 'cancelled' }))
  const result = await harness.call('GET', 'state')
  assert.equal(result.status, 200)
  assert.equal(result.headers['cache-control'], 'no-store')
  assert.equal(result.body.ok, true)
  assert.equal(result.body.state.credential.configured, false)
  assert.equal(result.body.state.credential.expiresAt, null)
  assert.equal(result.body.state.flow.available, true)
  assert.equal(result.body.state.flow.inFlight, false)
  assert.deepEqual(result.body.state.flow.methods, [FLOW])
  assert.equal(result.body.state.providerReady, true)
  assert.equal(result.body.state.attempt, null)
  harness.dispose()
})

test('relays notices and prompts, then reports the authorized credential', async () => {
  let harness
  const script = async (interaction) => {
    interaction.notify({
      message: 'A browser window should open. Complete login to finish.',
      url: 'https://auth.example.test/authorize?state=abc',
    })
    const method = await interaction.prompt(SELECT_PROMPT)
    assert.equal(method, 'browser')
    const code = await interaction.prompt({
      kind: 'text',
      message: 'Paste the authorization code',
      placeholder: 'http://localhost:1455/auth/callback',
    })
    assert.equal(code, 'http://localhost:1455/auth/callback?code=abc&state=xyz')
    harness.setRecord({
      kind: 'grant',
      payload: {
        type: 'oauth',
        access: 'secret-access-token',
        refresh: 'secret-refresh-token',
        expires: 1798697992917,
        accountId: 'account-id',
      },
    })
    return { status: 'authorized' }
  }
  harness = makeHarness(script)

  const started = await harness.call('POST', 'start', {})
  assert.equal(started.status, 200)
  const initial = started.body.state
  assert.equal(initial.attempt.status, 'running')
  assert.equal(initial.attempt.authUrl, 'https://auth.example.test/authorize?state=abc')
  assert.equal(initial.attempt.prompt.kind, 'select')
  assert.equal(initial.attempt.prompt.options[0].id, 'browser')

  const answerBrowser = await harness.call('POST', 'answer', {
    promptId: initial.attempt.prompt.id,
    value: 'browser',
  })
  assert.equal(answerBrowser.status, 200)
  await tick()
  const middle = await harness.state()
  assert.equal(middle.attempt.status, 'running')
  assert.equal(middle.attempt.prompt.kind, 'text')
  assert.equal(middle.attempt.prompt.message, 'Paste the authorization code')

  const answered = await harness.call('POST', 'answer', {
    promptId: middle.attempt.prompt.id,
    value: 'http://localhost:1455/auth/callback?code=abc&state=xyz',
  })
  assert.equal(answered.status, 200)
  await tick()
  const done = await harness.state()
  assert.equal(done.attempt.status, 'authorized')
  assert.equal(done.attempt.prompt, null)
  assert.equal(done.credential.configured, true)
  assert.equal(done.credential.expiresAt, 1798697992917)
  assert.equal(done.credential.kind, 'grant')
  assert.equal(done.flow.inFlight, false)

  const serialised = JSON.stringify(done)
  assert.equal(serialised.includes('secret-access-token'), false)
  assert.equal(serialised.includes('secret-refresh-token'), false)
  assert.equal(serialised.includes('account-id'), false)

  harness.dispose()
})

test('rejects a stale prompt answer and treats a second start as a no-op', async () => {
  const harness = makeHarness(async (interaction) => {
    await interaction.prompt(SELECT_PROMPT)
    return { status: 'authorized' }
  })
  await harness.call('POST', 'start', {})
  const state = await harness.state()
  const id = state.attempt.prompt.id

  const stale = await harness.call('POST', 'answer', { promptId: 'wrong-id', value: 'browser' })
  assert.equal(stale.status, 409)
  assert.equal(stale.body.error.code, 'stale-prompt')

  const secondStart = await harness.call('POST', 'start', {})
  assert.equal(secondStart.status, 200)
  assert.equal(secondStart.body.state.attempt.id, state.attempt.id)
  assert.equal(secondStart.body.state.attempt.prompt.id, id)

  const malformed = await harness.call('POST', 'answer', { promptId: id, value: 42 })
  assert.equal(malformed.status, 400)
  assert.equal(malformed.body.error.code, 'invalid-answer')

  harness.dispose()
})

test('cancel withdraws the running attempt', async () => {
  const harness = makeHarness(async (interaction) => {
    await interaction.prompt(SELECT_PROMPT)
    return { status: 'authorized' }
  })
  await harness.call('POST', 'start', {})
  const state = await harness.state()
  assert.equal(state.attempt.status, 'running')

  const cancelled = await harness.call('POST', 'cancel', {})
  assert.equal(cancelled.status, 200)
  await tick()
  await tick()
  const after = await harness.state()
  assert.equal(after.attempt.status, 'cancelled')
  assert.equal(after.attempt.prompt, null)
  assert.equal(after.flow.inFlight, false)
  assert.equal(after.credential.configured, false)

  harness.dispose()
})

test('logout deletes the credential and clears the last attempt', async () => {
  const harness = makeHarness(async (interaction) => {
    await interaction.prompt(SELECT_PROMPT)
    harness.setRecord({ kind: 'grant', payload: { type: 'oauth', expires: 1700000000000 } })
    return { status: 'authorized' }
  })
  await harness.call('POST', 'start', {})
  const running = await harness.state()
  await harness.call('POST', 'answer', { promptId: running.attempt.prompt.id, value: 'browser' })
  await tick()
  assert.equal((await harness.state()).credential.configured, true)

  const out = await harness.call('POST', 'logout', {})
  assert.equal(out.status, 200)
  assert.equal(out.body.state.credential.configured, false)
  assert.equal(out.body.state.attempt, null)
  assert.equal(harness.record, undefined)
  assert.equal(out.body.state.flow.inFlight, false)
  harness.dispose()
})

test('logout while a prompt is waiting cancels the attempt', async () => {
  const harness = makeHarness(async (interaction) => {
    await interaction.prompt(SELECT_PROMPT)
    return { status: 'authorized' }
  })
  await harness.call('POST', 'start', {})
  const out = await harness.call('POST', 'logout', {})
  assert.equal(out.status, 200)
  assert.equal(out.body.state.credential.configured, false)
  await tick()
  assert.equal((await harness.state()).attempt, null)
  harness.dispose()
})

test('reports a missing flow and refuses to start without one', async () => {
  const harness = makeHarness(async () => ({ status: 'authorized' }))
  harness.setFlowAvailable(false)
  const state = await harness.state()
  assert.equal(state.flow.available, false)
  assert.equal(state.flow.methods.length, 0)
  const start = await harness.call('POST', 'start', {})
  assert.equal(start.status, 409)
  assert.equal(start.body.error.code, 'flow-unavailable')
  harness.dispose()
})

test('owner-only admission and method checks guard every route', async () => {
  const harness = makeHarness(async () => ({ status: 'cancelled' }))
  const forbidden = await harness.call('GET', 'state', undefined, { owner: false })
  assert.equal(forbidden.status, 403)
  assert.equal(forbidden.body.ok, false)
  const wrongMethod = await harness.call('POST', 'state', {})
  assert.equal(wrongMethod.status, 405)
  assert.equal(wrongMethod.headers.allow, 'GET')
  harness.dispose()
})

test('an unknown method is refused and never starts the flow', async () => {
  const harness = makeHarness(async () => ({ status: 'authorized' }))
  const result = await harness.call('POST', 'start', { method: 'magic' })
  assert.equal(result.status, 400)
  assert.equal(result.body.error.code, 'unknown-method')
  assert.equal((await harness.state()).attempt, null)
  harness.dispose()
})

test('a library error exposes only a stable code, never its message', async () => {
  const harness = makeHarness(async () => {
    const error = new Error('token response: {"access_token":"super-secret-token"}')
    error.code = 'TOKEN_RESPONSE_INVALID'
    throw error
  })
  await harness.call('POST', 'start', {})
  await tick()
  const state = await harness.state()
  assert.equal(state.attempt.status, 'failed')
  assert.equal(state.attempt.error, 'TOKEN_RESPONSE_INVALID')
  assert.equal(JSON.stringify(state).includes('super-secret-token'), false)
  harness.dispose()
})
