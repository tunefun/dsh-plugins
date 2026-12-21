import test from 'node:test'
import assert from 'node:assert/strict'
import {
  EnrichmentError,
  buildMutateOps,
  buildPlan,
  listingUrl,
  parseListing,
} from '../src/core.ts'

const sample = {
  id: 'volcengine/deepseek-v4.1-flash',
  object: 'model',
  created: 1700000000,
  owned_by: 'APIG_Volcengine',
  credit: 0.08,
  name: 'DeepSeek V4.1 Flash (Volcengine 1214)',
  context_window: 1048576,
  max_output_tokens: 393216,
  input_modalities: ['text', 'image'],
  output_modalities: ['text'],
  effort: { supported_levels: ['low', 'high', 'max'], default_level: 'high' },
  api_capabilities: {
    anthropic_messages: {
      system_prompt_update: 'leading-only',
      tool_update: 'leading-only',
    },
  },
  supported_protocols: ['chat', 'response', 'anthropic'],
  max_tokens: 393216,
}

const parsedSample = parseListing({ data: [sample] }, 'openai-completions')

function planFor(configured, listing = parsedSample, options = {}) {
  return buildPlan({
    provider: 'volce-gateway',
    displayName: 'Volcengine gateway',
    api: 'openai-completions',
    baseURL: 'https://gateway.example/v1',
    revision: 3,
    overwrite: false,
    configured,
    listing,
    ...options,
  })
}

test('listingUrl uses the protocol-native model listing paths', () => {
  assert.equal(listingUrl('https://api.example/v1/', 'openai-completions'), 'https://api.example/v1/models')
  assert.equal(listingUrl('https://api.example/v1', 'openai-responses'), 'https://api.example/v1/models')
  assert.equal(listingUrl('https://api.anthropic.com', 'anthropic-messages'), 'https://api.anthropic.com/v1/models?limit=1000')
  assert.equal(listingUrl('https://api.anthropic.com/v1/', 'anthropic-messages'), 'https://api.anthropic.com/v1/models?limit=1000')
  assert.equal(listingUrl('https://gateway.example/v1beta', 'google-generative-ai'), 'https://gateway.example/v1beta/models?pageSize=1000')
})

test('the sample listing reads all fields the pi-ai profile can express', () => {
  const [model] = parseListing({ data: [sample] }, 'openai-completions')
  assert.equal(model.id, sample.id)
  assert.equal(model.name, sample.name)
  assert.equal(model.contextWindow, 1048576)
  assert.equal(model.maxTokens, 393216)
  assert.deepEqual(model.inputModalities, ['text', 'image'])
  assert.deepEqual(model.reasoningLevels, ['low', 'high', 'max'])
  assert.equal(model.defaultReasoningLevel, 'high')
  assert.deepEqual(model.compat, {
    supportsMidConvoSystemMessages: false,
    supportsMidConvoToolChanges: false,
  })
  assert.deepEqual(model.supportedProtocols, [
    'openai-completions',
    'openai-responses',
    'anthropic-messages',
  ])
  assert.equal(model.invalidInputModalities, undefined)
  assert.equal(model.invalidReasoningLevels, undefined)
})

test('the enriched models map uses the property key as id and skips primitive metadata', () => {
  const listing = parseListing({
    models: {
      'alias/model': { id: 'canonical/model', name: 'Alias', context_length: 128000, max_tokens: 8192 },
      directory: 'not a model',
      empty: { id: '' },
    },
  }, 'openai-completions')
  assert.deepEqual(listing.map(model => model.id), ['alias/model', 'empty'])
  assert.equal(listing[0].name, 'Alias')
  assert.equal(listing[0].contextWindow, 128000)
  assert.equal(listing[0].maxTokens, 8192)
})

test('data takes precedence over a models map; missing ids and bad capacities are ignored', () => {
  const listing = parseListing({
    data: [
      { id: 'good', context_window: 0, max_tokens: -1 },
      { name: 'no id' },
      { id: 'good', name: 'duplicate' },
    ],
    models: { map: { name: 'Map should not be read' } },
  }, 'openai-completions')
  assert.deepEqual(listing.map(model => model.id), ['good'])
  assert.equal(listing[0].contextWindow, undefined)
  assert.equal(listing[0].maxTokens, undefined)
  assert.equal(listing[0].name, undefined)
})

test('off, unknown modalities, and unknown effort levels are treated conservatively', () => {
  const [model] = parseListing({
    data: [{
      id: 'm',
      input_modalities: ['TEXT', 'audio', 'image'],
      effort: { supported_levels: ['off', 'HIGH', 'turbo'], default_level: 'high' },
    }],
  }, 'openai-completions')
  assert.deepEqual(model.inputModalities, ['text', 'image'])
  assert.deepEqual(model.invalidInputModalities, ['audio'])
  assert.deepEqual(model.reasoningLevels, ['off', 'high'])
  assert.deepEqual(model.invalidReasoningLevels, ['turbo'])
  assert.equal(model.defaultReasoningLevel, 'high')
})

test('Gemini listing strips models/, filters by generateContent, and maps token limits', () => {
  const listing = parseListing({
    models: [
      {
        name: 'models/gemini-2.5-pro',
        displayName: 'Gemini 2.5 Pro',
        inputTokenLimit: 1048576,
        outputTokenLimit: 65536,
        supportedGenerationMethods: ['generateContent', 'embedContent'],
      },
      {
        name: 'models/text-embedding-004',
        displayName: 'Embedding',
        supportedGenerationMethods: ['embedContent'],
      },
      { displayName: 'nameless' },
    ],
  }, 'google-generative-ai')
  assert.deepEqual(listing.map(model => model.id), ['gemini-2.5-pro'])
  assert.equal(listing[0].name, 'Gemini 2.5 Pro')
  assert.equal(listing[0].contextWindow, 1048576)
  assert.equal(listing[0].maxTokens, 65536)
})

test('malformed top-level listings fail with a helpful error', () => {
  assert.throws(() => parseListing({ models: [] }, 'openai-completions'), (error) => {
    assert.ok(error instanceof EnrichmentError)
    assert.equal(error.code, 'listing-shape')
    return true
  })
  assert.throws(() => parseListing({ data: [] }, 'google-generative-ai'), (error) => {
    assert.ok(error instanceof EnrichmentError)
    assert.equal(error.code, 'listing-shape')
    return true
  })
})

test('a missing profile field becomes a change and an existing different value is kept', () => {
  const configured = {
    models: [
      { id: sample.id, name: 'My own name', contextWindow: 999999, input: ['text'] },
      { id: 'not-listed', name: 'Stay put' },
    ],
  }
  const plan = planFor(configured)
  assert.equal(plan.counts.configured, 2)
  assert.equal(plan.counts.listed, 1)
  assert.equal(plan.counts.matched, 1)
  assert.equal(plan.counts.notListed, 1)
  assert.equal(plan.counts.listedOnly, 0)

  const fields = plan.changes.filter(change => change.scope === 'model').map(change => change.field)
  assert.deepEqual(fields, ['maxTokens', 'reasoningEfforts'])
  const conflicts = plan.conflicts.map(change => change.field)
  assert.deepEqual(conflicts, ['name', 'contextWindow', 'input'])
  assert.ok(plan.issues.some(issue => issue.kind === 'configured-not-listed' && issue.ids.includes('not-listed')))

  const anthropicPlan = planFor(configured, parsedSample, { api: 'anthropic-messages' })
  assert.ok(anthropicPlan.changes.some(change => change.field === 'compat.supportsMidConvoSystemMessages'))
  assert.ok(anthropicPlan.changes.some(change => change.field === 'compat.supportsMidConvoToolChanges'))
})

test('overwrite replaces differing values and route reasoning follows a shared default', () => {
  const configured = {
    models: [{
      id: sample.id,
      name: 'My own name',
      input: ['text'],
      reasoningEfforts: false,
    }],
  }
  const plan = planFor(configured, parsedSample, { overwrite: true })
  assert.equal(plan.conflicts.length, 0)
  const fields = plan.changes.map(change => change.field)
  assert.ok(fields.includes('name'))
  assert.ok(fields.includes('input'))
  assert.ok(fields.includes('reasoningEfforts'))
  assert.ok(fields.includes('reasoning'))
  const reasoning = plan.changes.find(change => change.scope === 'provider')
  assert.equal(reasoning.field, 'reasoning')
  assert.equal(reasoning.next, 'high')
})

test('an empty input list is treated as unset, not as a conflicting value', () => {
  const plan = planFor({ models: [{ id: sample.id, input: [] }] })
  const inputChange = plan.changes.find(change => change.field === 'input')
  assert.deepEqual(inputChange.current, [])
  assert.deepEqual(inputChange.next, ['text', 'image'])
  assert.equal(plan.conflicts.some(change => change.field === 'input'), false)
})

test('disagreeing or partial default levels leave the route-level default untouched', () => {
  const other = {
    id: 'other-model',
    effort: { supported_levels: ['low', 'high'], default_level: 'low' },
  }
  const disagree = planFor(
    { models: [{ id: sample.id }, { id: other.id }] },
    parseListing({ data: [sample, other] }, 'openai-completions'),
  )
  assert.equal(disagree.changes.some(change => change.scope === 'provider'), false)
  const issue = disagree.issues.find(entry => entry.kind === 'default-reasoning-disagreement')
  assert.deepEqual(issue.levels, ['high', 'low'])

  const noEffort = { id: 'plain', name: 'Plain' }
  const partial = planFor(
    { models: [{ id: sample.id }, { id: noEffort.id }] },
    parseListing({ data: [sample, noEffort] }, 'openai-completions'),
  )
  assert.equal(partial.changes.some(change => change.scope === 'provider'), false)
  assert.equal(partial.issues.some(entry => entry.kind === 'default-reasoning-disagreement'), false)
})

test('protocol mismatches and unknown metadata become notes, not writes', () => {
  const listing = parseListing({ data: [{
    ...sample,
    input_modalities: ['text', 'audio'],
    effort: { supported_levels: ['high', 'turbo'] },
    supported_protocols: ['response'],
  }] }, 'openai-completions')
  const plan = planFor({ models: [{ id: sample.id }] }, listing)
  assert.ok(plan.issues.some(issue => issue.kind === 'unknown-input-modality'))
  assert.ok(plan.issues.some(issue => issue.kind === 'unknown-reasoning-level'))
  assert.ok(plan.issues.some(issue => issue.kind === 'protocol-mismatch' && issue.api === 'openai-completions'))
  assert.ok(plan.issues.some(issue => issue.kind === 'listed-not-configured') === false)
})

test('buildMutateOps writes only touched model entries and preserves other profile fields', () => {
  const configured = {
    api: 'openai-completions',
    baseURL: 'https://gateway.example/v1',
    reasoning: undefined,
    models: [
      { id: sample.id, name: 'My own name', contextWindow: 999999, input: ['text'], custom: 'keep' },
      { id: 'not-listed', name: 'Stay put' },
    ],
  }
  const plan = planFor(configured, parsedSample, { api: 'anthropic-messages' })
  const ops = buildMutateOps(['providers', 'volce-gateway'], configured, plan)
  assert.equal(ops.filter(op => op.path.at(-2) === 'models').length, 1)
  const modelOp = ops.find(op => op.path.at(-2) === 'models')
  assert.deepEqual(modelOp.path, ['providers', 'volce-gateway', 'models', '0'])
  assert.equal(modelOp.value.custom, 'keep')
  assert.equal(modelOp.value.name, 'My own name')
  assert.deepEqual(modelOp.value.input, ['text'])
  assert.deepEqual(modelOp.value.reasoningEfforts, {
    low: 'low',
    high: 'high',
    max: 'max',
  })
  assert.deepEqual(modelOp.value.compat, {
    supportsMidConvoSystemMessages: false,
    supportsMidConvoToolChanges: false,
  })
  assert.ok(!ops.some(op => op.path.at(-2) === 'models' && op.path.at(-1) === '1'))
  assert.ok(ops.some(op => op.path.at(-1) === 'reasoning' && op.value === 'high'))
})

test('already complete models produce no changes and no writes', () => {
  const configured = {
    reasoning: 'high',
    models: [{
      id: sample.id,
      name: sample.name,
      contextWindow: 1048576,
      maxTokens: 393216,
      input: ['text', 'image'],
      reasoningEfforts: { low: 'low', high: 'high', max: 'max' },
      compat: {
        supportsMidConvoSystemMessages: false,
        supportsMidConvoToolChanges: false,
      },
    }],
  }
  const plan = planFor(configured)
  assert.equal(plan.changes.length, 0)
  assert.equal(plan.conflicts.length, 0)
  assert.deepEqual(buildMutateOps(['providers', 'volce-gateway'], configured, plan), [])
})

test('a model that lists only off has no usable reasoning levels', () => {
  const [model] = parseListing({ data: [{ id: 'm', effort: { supported_levels: ['off'] } }] }, 'openai-completions')
  const plan = planFor({ models: [{ id: 'm' }] }, [model])
  assert.equal(plan.changes.some(change => change.field === 'reasoningEfforts'), false)
  assert.ok(plan.issues.some(issue => issue.kind === 'no-usable-reasoning-levels'))
})
