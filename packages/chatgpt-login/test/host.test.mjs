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
      async modifyRecord(key, mutate) {
        assert.equal(key, KEY)
        const next = await mutate(record)
        if (next !== undefined) record = next
        return record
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
  const usageForbidden = await harness.call('GET', 'usage', undefined, { owner: false })
  assert.equal(usageForbidden.status, 403)
  assert.equal(usageForbidden.body.ok, false)
  const usageWrongMethod = await harness.call('POST', 'usage', {})
  assert.equal(usageWrongMethod.status, 405)
  assert.equal(usageWrongMethod.headers.allow, 'GET')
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

const USAGE_URL = 'https://chatgpt.com/backend-api/wham/usage'
const TOKEN_URL = 'https://auth.openai.com/oauth/token'

/** Replace global fetch for one test; `after` restores it even on failure. */
function stubUsageFetch(t, handler) {
  const original = globalThis.fetch
  const calls = []
  globalThis.fetch = async (url, init) => {
    const call = { url: String(url), init }
    calls.push(call)
    const reply = await handler(call)
    return new Response(JSON.stringify(reply.body), {
      status: reply.status ?? 200,
      headers: { 'content-type': 'application/json' },
    })
  }
  t.after(() => { globalThis.fetch = original })
  return calls
}

function accessJwt(accountId) {
  const payload = Buffer.from(JSON.stringify({
    'https://api.openai.com/auth': { chatgpt_account_id: accountId },
  })).toString('base64url')
  return `header.${payload}.signature`
}

test('usage route returns whitelisted Codex windows and caches the result', async (t) => {
  const harness = makeHarness(async () => ({ status: 'cancelled' }))
  const before = Date.now()
  harness.setRecord({
    kind: 'grant',
    payload: {
      type: 'oauth',
      access: 'usage-access-token',
      refresh: 'usage-refresh-token',
      expires: before + 3_600_000,
      accountId: 'acct-usage',
    },
  })
  const calls = stubUsageFetch(t, () => ({
    status: 200,
    body: {
      user_id: 'user-private',
      account_id: 'acct-usage',
      email: 'private@example.test',
      plan_type: 'plus',
      rate_limit: {
        allowed: true,
        limit_reached: false,
        primary_window: { used_percent: 12, limit_window_seconds: 18000, reset_at: 1790000000 },
        secondary_window: { used_percent: '34.5', limit_window_seconds: 604800, reset_after_seconds: 3600 },
      },
    },
  }))

  const result = await harness.call('GET', 'usage')
  assert.equal(result.status, 200)
  assert.equal(result.headers['cache-control'], 'no-store')
  assert.equal(result.body.ok, true)
  const usage = result.body.usage
  assert.equal(usage.status, 'ready')
  assert.equal(usage.plan, 'plus')
  assert.equal(usage.limitReached, false)
  assert.equal(usage.errorCode, null)
  assert.deepEqual(usage.windows.map(window => window.windowSeconds), [18000, 604800])
  assert.equal(usage.windows[0].usedPercent, 12)
  assert.equal(usage.windows[0].resetsAt, 1790000000 * 1000)
  assert.equal(usage.windows[1].usedPercent, 34.5)
  assert.ok(usage.windows[1].resetsAt >= before + 3_600_000)
  assert.ok(usage.windows[1].resetsAt <= Date.now() + 3_600_000)

  const serialised = JSON.stringify(result.body)
  for (const secret of ['usage-access-token', 'usage-refresh-token', 'private@example.test', 'user-private', 'acct-usage']) {
    assert.equal(serialised.includes(secret), false, `${secret} is not returned`)
  }
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, USAGE_URL)
  assert.equal(calls[0].init.method, 'GET')
  assert.equal(calls[0].init.redirect, 'error')
  assert.ok(calls[0].init.signal instanceof AbortSignal)
  const headers = new Headers(calls[0].init.headers)
  assert.equal(headers.get('authorization'), 'Bearer usage-access-token')
  assert.equal(headers.get('chatgpt-account-id'), 'acct-usage')
  assert.equal(headers.get('originator'), 'pi')

  const cached = await harness.call('GET', 'usage')
  assert.equal(cached.status, 200)
  assert.deepEqual(cached.body.usage.windows, usage.windows)
  assert.equal(calls.length, 1)

  await harness.call('POST', 'logout', {})
  harness.setRecord({
    kind: 'grant',
    payload: {
      type: 'oauth',
      access: 'usage-access-token',
      refresh: 'usage-refresh-token',
      expires: Date.now() + 3_600_000,
      accountId: 'acct-usage',
    },
  })
  const afterLogout = await harness.call('GET', 'usage')
  assert.equal(afterLogout.status, 200)
  assert.equal(afterLogout.body.usage.status, 'ready')
  assert.equal(calls.length, 2)
  harness.dispose()
})

test('usage refreshes an expiring OAuth grant through the credential store', async (t) => {
  const harness = makeHarness(async () => ({ status: 'cancelled' }))
  harness.setRecord({
    kind: 'grant',
    payload: {
      type: 'oauth',
      access: 'expired-access',
      refresh: 'old-refresh',
      expires: Date.now() - 1000,
      accountId: 'acct-old',
    },
  })
  const nextAccess = accessJwt('acct-new')
  const calls = stubUsageFetch(t, (call) => {
    if (call.url === TOKEN_URL) {
      return { status: 200, body: { access_token: nextAccess, refresh_token: 'new-refresh', expires_in: 3600 } }
    }
    assert.equal(call.url, USAGE_URL)
    return {
      status: 200,
      body: {
        plan_type: 'pro',
        rate_limit: {
          limit_reached: false,
          primary_window: { used_percent: 50, limit_window_seconds: 604800, reset_at: 1790000000 },
          secondary_window: null,
        },
      },
    }
  })

  const result = await harness.call('GET', 'usage')
  assert.equal(result.status, 200)
  assert.equal(result.body.usage.status, 'ready')
  assert.equal(result.body.usage.plan, 'pro')
  assert.deepEqual(result.body.usage.windows.map(window => window.windowSeconds), [604800])
  assert.equal(calls.length, 2)
  assert.equal(calls[0].url, TOKEN_URL)
  assert.equal(calls[0].init.method, 'POST')
  const tokenBody = new URLSearchParams(String(calls[0].init.body))
  assert.equal(tokenBody.get('grant_type'), 'refresh_token')
  assert.equal(tokenBody.get('refresh_token'), 'old-refresh')
  assert.equal(tokenBody.get('client_id'), 'app_EMoamEEZ73f0CkXaXp7hrann')
  const usageHeaders = new Headers(calls[1].init.headers)
  assert.equal(usageHeaders.get('authorization'), `Bearer ${nextAccess}`)
  assert.equal(usageHeaders.get('chatgpt-account-id'), 'acct-new')
  assert.equal(harness.record.kind, 'grant')
  assert.equal(harness.record.payload.type, 'oauth')
  assert.equal(harness.record.payload.access, nextAccess)
  assert.equal(harness.record.payload.refresh, 'new-refresh')
  assert.equal(harness.record.payload.accountId, 'acct-new')
  assert.ok(harness.record.payload.expires > Date.now())
  const serialised = JSON.stringify(result.body)
  assert.equal(serialised.includes(nextAccess), false)
  assert.equal(serialised.includes('new-refresh'), false)
  harness.dispose()
})

test('usage refreshes once and retries after a rejected access token', async (t) => {
  const harness = makeHarness(async () => ({ status: 'cancelled' }))
  harness.setRecord({
    kind: 'grant',
    payload: {
      type: 'oauth',
      access: 'rejected-access',
      refresh: 'retry-refresh',
      expires: Date.now() + 3_600_000,
      accountId: 'acct-retry',
    },
  })
  const nextAccess = accessJwt('acct-retry')
  let usageCalls = 0
  const calls = stubUsageFetch(t, (call) => {
    if (call.url === TOKEN_URL) {
      return { status: 200, body: { access_token: nextAccess, refresh_token: 'rotated-refresh', expires_in: 3600 } }
    }
    assert.equal(call.url, USAGE_URL)
    usageCalls++
    if (usageCalls === 1) return { status: 401, body: { error: 'token rejected' } }
    return {
      status: 200,
      body: {
        plan_type: 'plus',
        rate_limit: {
          limit_reached: false,
          primary_window: { used_percent: 7, limit_window_seconds: 18000, reset_at: 1790000000 },
        },
      },
    }
  })

  const result = await harness.call('GET', 'usage')
  assert.equal(result.status, 200)
  assert.equal(result.body.usage.status, 'ready')
  assert.deepEqual(result.body.usage.windows.map(window => window.usedPercent), [7])
  assert.deepEqual(calls.map(call => call.url), [USAGE_URL, TOKEN_URL, USAGE_URL])
  assert.equal(new Headers(calls[2].init.headers).get('authorization'), `Bearer ${nextAccess}`)
  assert.equal(harness.record.payload.refresh, 'rotated-refresh')
  harness.dispose()
})

test('usage maps an unauthorized reply to a stable code without returning its body', async (t) => {
  const harness = makeHarness(async () => ({ status: 'cancelled' }))
  harness.setRecord({
    kind: 'grant',
    payload: {
      type: 'oauth',
      access: 'unauthorized-access',
      refresh: '',
      expires: Date.now() + 3_600_000,
      accountId: 'acct-usage',
    },
  })
  stubUsageFetch(t, () => ({ status: 401, body: { error: 'server-secret-detail' } }))
  const result = await harness.call('GET', 'usage')
  assert.equal(result.status, 200)
  assert.equal(result.body.usage.status, 'error')
  assert.equal(result.body.usage.errorCode, 'usage-unauthorized')
  assert.equal(JSON.stringify(result.body).includes('server-secret-detail'), false)
  harness.dispose()
})

test('usage reports signed-out without touching the network', async (t) => {
  const harness = makeHarness(async () => ({ status: 'cancelled' }))
  const calls = stubUsageFetch(t, () => { throw new Error('must not fetch while signed out') })
  const result = await harness.call('GET', 'usage')
  assert.equal(result.status, 200)
  assert.equal(result.body.usage.status, 'signed-out')
  assert.equal(result.body.usage.errorCode, 'usage-signed-out')
  assert.equal(calls.length, 0)
  harness.dispose()
})
