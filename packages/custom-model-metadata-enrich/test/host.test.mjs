import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { apply } from '../src/index.ts'

const sample = {
  id: 'model-a',
  name: 'Model A',
  context_window: 200000,
  max_output_tokens: 16384,
  input_modalities: ['text', 'image'],
  effort: { supported_levels: ['low', 'high'], default_level: 'high' },
  api_capabilities: {
    anthropic_messages: {
      system_prompt_update: 'leading-only',
      tool_update: 'leading-only',
    },
  },
  supported_protocols: ['chat', 'response', 'anthropic'],
}

async function listen(handler) {
  const server = createServer(handler)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  return {
    server,
    origin: `http://127.0.0.1:${String(address.port)}`,
  }
}

async function close(server) {
  server.close()
  await once(server, 'close')
}

function applyOps(root, ops) {
  const next = structuredClone(root)
  for (const op of ops) {
    let node = next
    for (let index = 0; index < op.path.length - 1; index += 1) {
      const key = op.path[index]
      if (node[key] === undefined) node[key] = {}
      node = node[key]
    }
    node[op.path[op.path.length - 1]] = structuredClone(op.value)
  }
  return next
}

async function post(base, path, body) {
  const response = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body),
  })
  return { status: response.status, body: await response.json() }
}

test('host routes list one user custom provider, preview, and apply only its model fields', async (t) => {
  const requests = []
  let served = [sample]
  const upstream = await listen((req, res) => {
    requests.push({ url: req.url, authorization: req.headers.authorization, accept: req.headers.accept })
    if (req.url === '/v1/models' && req.headers.authorization === 'Bearer test-key') {
      res.statusCode = 200
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ data: served }))
      return
    }
    res.statusCode = 401
    res.end()
  })
  t.after(() => close(upstream.server))

  const state = {
    revision: 7,
    effectiveProviders: {
      volce: {
        api: 'openai-completions',
        baseURL: `${upstream.origin}/v1`,
        apiKeyEnv: 'VOLCE_API_KEY',
        models: [
          { id: 'model-a', name: 'My name' },
          { id: 'missing-model', name: 'Not listed' },
        ],
      },
      other: {
        api: 'openai-completions',
        baseURL: `${upstream.origin}/v1`,
        models: [{ id: 'other-model' }],
      },
    },
    userProviders: {
      volce: {
        api: 'openai-completions',
        baseURL: `${upstream.origin}/v1`,
        apiKeyEnv: 'VOLCE_API_KEY',
        models: [
          { id: 'model-a', name: 'My name' },
          { id: 'missing-model', name: 'Not listed' },
        ],
      },
      other: {
        api: 'openai-completions',
        baseURL: `${upstream.origin}/v1`,
        models: [{ id: 'other-model' }],
      },
    },
    mutateCalls: 0,
  }

  const directory = [
    {
      provider: 'volce',
      displayName: 'Volce Gateway',
      settingsNs: 'llm-pi-ai',
      settingsPath: ['providers', 'volce'],
      declared: true,
    },
    {
      provider: 'other',
      displayName: 'Other',
      settingsNs: 'llm-pi-ai',
      settingsPath: ['providers', 'other'],
      declared: true,
    },
    {
      provider: 'openai',
      displayName: 'OpenAI',
      settingsNs: 'llm-pi-ai',
      settingsPath: ['providers', 'openai'],
      declared: false,
    },
    {
      provider: 'team-gateway',
      displayName: 'Deployment gateway',
      settingsNs: 'llm-pi-ai',
      settingsPath: ['providers', 'team-gateway'],
      declared: true,
    },
  ]

  const describe = () => [{
    ns: 'llm-pi-ai',
    autoGenerate: false,
    revision: state.revision,
    value: { providers: state.effectiveProviders },
    user: { providers: state.userProviders },
    schema: {},
    applies: 'live',
    secrets: [],
  }]

  const routes = new Map()
  const ctx = {
    settings: {
      describe,
      mutate: async (ns, ops, expectedRevision) => {
        assert.equal(ns, 'llm-pi-ai')
        if (expectedRevision !== state.revision) {
          const error = new Error('settings changed since it was read')
          error.code = 'SETTINGS_CONFLICT'
          throw error
        }
        state.mutateCalls += 1
        const nextUser = applyOps({ providers: state.userProviders }, ops)
        const nextEffective = applyOps({ providers: state.effectiveProviders }, ops)
        state.userProviders = nextUser.providers
        state.effectiveProviders = nextEffective.providers
        state.revision += 1
      },
    },
    llm: { listConfigurableProviders: () => directory },
    get: name => name === 'credentials'
      ? { resolve: async ref => ref === 'VOLCE_API_KEY' ? { value: '  test-key  ' } : undefined }
      : undefined,
    logger: { warn: () => {} },
    inject: (_deps, callback) => {
      const webCtx = {
        webServer: {
          register: (route) => {
            routes.set(route.path, route.handler)
            return () => {}
          },
        },
        effect: (fn) => fn(),
      }
      callback(webCtx)
    },
  }
  apply(ctx)

  const plugin = await listen((req, res) => {
    if (req.method === 'GET' && req.url === '/tunefun-custom-model-metadata-enrich/providers') {
      routes.get('/tunefun-custom-model-metadata-enrich/providers')(req, res, { principal: { kind: 'owner' } })
      return
    }
    if (req.method === 'POST' && req.url === '/tunefun-custom-model-metadata-enrich/preview') {
      void routes.get('/tunefun-custom-model-metadata-enrich/preview')(req, res, { principal: { kind: 'owner' } })
      return
    }
    if (req.method === 'POST' && req.url === '/tunefun-custom-model-metadata-enrich/apply') {
      void routes.get('/tunefun-custom-model-metadata-enrich/apply')(req, res, { principal: { kind: 'owner' } })
      return
    }
    res.statusCode = 404
    res.end()
  })
  t.after(() => close(plugin.server))

  const providersResponse = await fetch(`${plugin.origin}/tunefun-custom-model-metadata-enrich/providers`)
  assert.equal(providersResponse.status, 200)
  const providersBody = await providersResponse.json()
  assert.equal(providersBody.ok, true)
  assert.deepEqual(providersBody.providers.map(provider => provider.provider), ['other', 'volce'])
  assert.equal(providersBody.providers[1].api, 'openai-completions')
  assert.equal(providersBody.providers[1].modelCount, 2)

  const preview = await post(plugin.origin, '/tunefun-custom-model-metadata-enrich/preview', {
    provider: 'volce',
    overwrite: false,
  })
  assert.equal(preview.status, 200)
  assert.equal(preview.body.ok, true)
  assert.match(preview.body.plan.digest, /^[0-9a-f]{64}$/)
  assert.equal(preview.body.plan.revision, 7)
  assert.equal(preview.body.plan.provider, 'volce')
  assert.equal(preview.body.plan.counts.configured, 2)
  assert.equal(preview.body.plan.counts.listed, 1)
  assert.equal(preview.body.plan.counts.matched, 1)
  assert.equal(preview.body.plan.counts.notListed, 1)
  assert.deepEqual(
    preview.body.plan.changes.map(change => change.field).sort(),
    ['contextWindow', 'input', 'maxTokens', 'reasoning', 'reasoningEfforts'].sort(),
  )
  assert.deepEqual(preview.body.plan.conflicts.map(change => change.field), ['name'])
  assert.equal(state.mutateCalls, 0)
  assert.equal(requests.length, 1)
  assert.equal(requests[0].url, '/v1/models')
  assert.equal(requests[0].authorization, 'Bearer test-key')
  assert.equal(requests[0].accept, 'application/json')

  const applied = await post(plugin.origin, '/tunefun-custom-model-metadata-enrich/apply', {
    provider: 'volce',
    overwrite: false,
    expectedRevision: preview.body.plan.revision,
    expectedDigest: preview.body.plan.digest,
  })
  assert.equal(applied.status, 200)
  assert.equal(applied.body.ok, true)
  assert.equal(applied.body.applied, true)
  assert.equal(state.mutateCalls, 1)
  assert.equal(state.revision, 8)

  const volce = state.userProviders.volce
  assert.equal(volce.reasoning, 'high')
  assert.equal(volce.models[0].name, 'My name')
  assert.equal(volce.models[0].contextWindow, 200000)
  assert.equal(volce.models[0].maxTokens, 16384)
  assert.deepEqual(volce.models[0].input, ['text', 'image'])
  assert.deepEqual(volce.models[0].reasoningEfforts, { low: 'low', high: 'high' })
  assert.equal(volce.models[0].compat, undefined)
  assert.deepEqual(volce.models[1], { id: 'missing-model', name: 'Not listed' })
  assert.deepEqual(state.userProviders.other, {
    api: 'openai-completions',
    baseURL: `${upstream.origin}/v1`,
    models: [{ id: 'other-model' }],
  })

  const afterApply = await post(plugin.origin, '/tunefun-custom-model-metadata-enrich/preview', {
    provider: 'volce',
    overwrite: false,
  })
  assert.equal(afterApply.body.plan.changes.length, 0)
  assert.deepEqual(afterApply.body.plan.conflicts.map(change => change.field), ['name'])
  assert.equal(afterApply.body.plan.revision, 8)

  // The endpoint changes between preview and apply: the digest check refuses
  // the old preview even though the settings revision is untouched.
  served = [{ ...sample, name: 'Changed after preview' }]
  const staleEndpoint = await post(plugin.origin, '/tunefun-custom-model-metadata-enrich/apply', {
    provider: 'volce',
    overwrite: false,
    expectedRevision: afterApply.body.plan.revision,
    expectedDigest: afterApply.body.plan.digest,
  })
  assert.equal(staleEndpoint.status, 409)
  assert.equal(staleEndpoint.body.ok, false)
  assert.equal(staleEndpoint.body.code, 'preview-stale')
  assert.equal(state.mutateCalls, 1)

  state.revision += 1
  const stale = await post(plugin.origin, '/tunefun-custom-model-metadata-enrich/apply', {
    provider: 'volce',
    overwrite: false,
    expectedRevision: afterApply.body.plan.revision,
    expectedDigest: afterApply.body.plan.digest,
  })
  assert.equal(stale.status, 409)
  assert.equal(stale.body.ok, false)
  assert.equal(stale.body.code, 'conflict')
  assert.equal(state.mutateCalls, 1)
})

test('host routes refuse deployments and non-owner callers', async (t) => {
  const routes = new Map()
  const ctx = {
    settings: { describe: () => [] },
    llm: { listConfigurableProviders: () => [] },
    get: () => undefined,
    logger: { warn: () => {} },
    inject: (_deps, callback) => callback({
      webServer: {
        register: (route) => {
          routes.set(route.path, route.handler)
          return () => {}
        },
      },
      effect: (fn) => fn(),
    }),
  }
  apply(ctx)
  assert.equal(routes.size, 3)

  const handlers = [...routes.values()]
  let output
  const res = {
    statusCode: 200,
    headers: {},
    writableEnded: false,
    setHeader(name, value) { this.headers[name] = value },
    end(body) { this.writableEnded = true; output = body },
  }
  await handlers[0]({ method: 'GET', headers: {} }, res, { principal: { kind: 'guest' } })
  assert.equal(res.statusCode, 403)
  assert.match(String(output), /owner access required/)
})
