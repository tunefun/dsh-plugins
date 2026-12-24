/**
 * Pure metadata-reading and comparison logic for the provider metadata plugin.
 *
 * Nothing here touches Cordis: the Host half loads a profile, calls the
 * provider endpoint, and hands the decoded listing to these functions. That
 * keeps the mapping rules testable without a running Harness.
 */
import { isDeepStrictEqual } from 'node:util'
import type { ChangeView, IssueView, PlanView } from './shared.ts'

/** The user-settings namespace whose provider profiles carry pi-ai model fields. */
export const SETTINGS_NS = 'llm-pi-ai'

/** Wire protocols the custom model API card can configure. */
export const SUPPORTED_PROTOCOLS = [
  'openai-completions',
  'openai-responses',
  'anthropic-messages',
  'google-generative-ai',
] as const

/** One supported protocol name. */
export type SupportedProtocol = (typeof SUPPORTED_PROTOCOLS)[number]

/** Input modalities pi-ai can store on a custom model entry. */
export const INPUT_MODALITIES = ['text', 'image'] as const

/** Reasoning levels the pi-ai profile accepts as `reasoningEfforts` keys. */
export const REASONING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const

/** One reasoning level name. */
export type ReasoningLevel = (typeof REASONING_LEVELS)[number]

const INPUT_SET: ReadonlySet<string> = new Set(INPUT_MODALITIES)
const REASONING_SET: ReadonlySet<string> = new Set(REASONING_LEVELS)
const PROTOCOL_SET: ReadonlySet<string> = new Set(SUPPORTED_PROTOCOLS)
const PROTOCOL_TOKEN: Readonly<Record<string, SupportedProtocol>> = {
  chat: 'openai-completions',
  response: 'openai-responses',
  anthropic: 'anthropic-messages',
}
const COMPAT_CAPABILITIES: ReadonlyArray<readonly [string, CompatField]> = [
  ['system_prompt_update', 'supportsMidConvoSystemMessages'],
  ['tool_update', 'supportsMidConvoToolChanges'],
]
const COMPAT_FIELDS = ['supportsMidConvoSystemMessages', 'supportsMidConvoToolChanges'] as const
type CompatField = (typeof COMPAT_FIELDS)[number]

/** A failure with an HTTP status for the Host route that answers the browser. */
export class EnrichmentError extends Error {
  readonly status: number
  readonly code: string
  constructor(message: string, status = 400, code = 'bad-request') {
    super(message)
    this.name = 'EnrichmentError'
    this.status = status
    this.code = code
  }
}

/** Whether a value is a plain JSON object. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function positiveInteger(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined
}

function stringValueForIssue(value: unknown): string {
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

/** One model from a model-listing reply, including the fields stock DSH ignores. */
export interface ListedModel {
  id: string
  name?: string
  contextWindow?: number
  maxTokens?: number
  inputModalities?: string[]
  invalidInputModalities?: string[]
  reasoningLevels?: string[]
  invalidReasoningLevels?: string[]
  defaultReasoningLevel?: string
  compat?: Partial<Record<CompatField, boolean>>
  unmappedCapabilities?: Array<{ field: string; value: string }>
  supportedProtocols?: string[]
}

/**
 * Build the model-listing URL for one protocol, matching DSH's built-in
 * discovery: OpenAI bases keep their path and append `/models`; Anthropic's
 * root loses one trailing `/v1`; Gemini gets a page size.
 */
export function listingUrl(baseURL: string, api: string): string {
  const base = baseURL.replace(/\/+$/, '')
  if (api === 'google-generative-ai') return `${base}/models?pageSize=1000`
  if (api !== 'anthropic-messages') return `${base}/models`
  const root = base.endsWith('/v1') ? base.slice(0, -3) : base
  return `${root}/v1/models?limit=1000`
}

/**
 * Read the provider-extension fields that pi-ai's profile can represent.
 * Only known, writable values are kept; unknown ones are recorded separately
 * so the panel can explain what was ignored.
 */
function readExtras(raw: Record<string, unknown>): Pick<
  ListedModel,
  | 'inputModalities'
  | 'invalidInputModalities'
  | 'reasoningLevels'
  | 'invalidReasoningLevels'
  | 'defaultReasoningLevel'
  | 'compat'
  | 'unmappedCapabilities'
  | 'supportedProtocols'
> {
  const extras: Pick<
    ListedModel,
    | 'inputModalities'
    | 'invalidInputModalities'
    | 'reasoningLevels'
    | 'invalidReasoningLevels'
    | 'defaultReasoningLevel'
    | 'compat'
    | 'unmappedCapabilities'
    | 'supportedProtocols'
  > = {}

  const modalitiesRaw = Array.isArray(raw['input_modalities'])
    ? raw['input_modalities']
    : Array.isArray(raw['inputModalities']) ? raw['inputModalities'] : undefined
  if (modalitiesRaw !== undefined) {
    const valid: string[] = []
    const unknown: string[] = []
    for (const item of modalitiesRaw) {
      if (typeof item !== 'string') continue
      const normalized = item.trim().toLowerCase()
      if (INPUT_SET.has(normalized)) {
        if (!valid.includes(normalized)) valid.push(normalized)
      } else if (!unknown.includes(item)) {
        unknown.push(item)
      }
    }
    if (valid.length > 0) extras.inputModalities = valid
    if (unknown.length > 0) extras.invalidInputModalities = unknown
  }

  const effort = raw['effort']
  if (isRecord(effort)) {
    const levels = effort['supported_levels']
    if (Array.isArray(levels)) {
      const valid: string[] = []
      const unknown: string[] = []
      for (const item of levels) {
        if (typeof item !== 'string') continue
        const normalized = item.trim().toLowerCase()
        if (REASONING_SET.has(normalized)) {
          if (!valid.includes(normalized)) valid.push(normalized)
        } else if (!unknown.includes(item)) {
          unknown.push(item)
        }
      }
      if (valid.length > 0) extras.reasoningLevels = valid
      if (unknown.length > 0) extras.invalidReasoningLevels = unknown
    }
    const fallback = nonEmptyString(effort['default_level'])
    if (fallback !== undefined) {
      const normalized = fallback.trim().toLowerCase()
      if (REASONING_SET.has(normalized)) extras.defaultReasoningLevel = normalized
    }
  }

  const capabilities = raw['api_capabilities']
  const anthropic = isRecord(capabilities) ? capabilities['anthropic_messages'] : undefined
  if (isRecord(anthropic)) {
    const compat: Partial<Record<CompatField, boolean>> = {}
    const unmapped: Array<{ field: string; value: string }> = []
    for (const [source, target] of COMPAT_CAPABILITIES) {
      if (!Object.hasOwn(anthropic, source)) continue
      const value = anthropic[source]
      if (value === 'leading-only') compat[target] = false
      else unmapped.push({
        field: `api_capabilities.anthropic_messages.${source}`,
        value: stringValueForIssue(value),
      })
    }
    if (Object.keys(compat).length > 0) extras.compat = compat
    if (unmapped.length > 0) extras.unmappedCapabilities = unmapped
  }

  const protocols = raw['supported_protocols']
  if (Array.isArray(protocols)) {
    const mapped: string[] = []
    for (const token of protocols) {
      if (typeof token !== 'string') continue
      const api = PROTOCOL_TOKEN[token]
        ?? (PROTOCOL_SET.has(token) ? token as SupportedProtocol : undefined)
      if (api !== undefined && !mapped.includes(api)) mapped.push(api)
    }
    if (mapped.length > 0) extras.supportedProtocols = mapped
  }

  return extras
}

function readNamedCapacities(raw: Record<string, unknown>): Pick<ListedModel, 'contextWindow' | 'maxTokens'> {
  const limit = isRecord(raw['limit']) ? raw['limit'] : undefined
  const topProvider = isRecord(raw['top_provider']) ? raw['top_provider'] : undefined
  const contextWindow = positiveInteger(raw['contextWindow'])
    ?? positiveInteger(raw['context_window'])
    ?? positiveInteger(raw['context_length'])
    ?? positiveInteger(raw['max_input_tokens'])
    ?? (limit === undefined ? undefined : positiveInteger(limit['context']))
  const maxTokens = positiveInteger(raw['maxOutputTokens'])
    ?? positiveInteger(raw['max_output_tokens'])
    ?? positiveInteger(raw['maxTokens'])
    ?? positiveInteger(raw['max_tokens'])
    ?? (limit === undefined ? undefined : positiveInteger(limit['output']))
    ?? (topProvider === undefined ? undefined : positiveInteger(topProvider['max_completion_tokens']))
  return {
    ...contextWindow === undefined ? {} : { contextWindow },
    ...maxTokens === undefined ? {} : { maxTokens },
  }
}

/**
 * Decode one model listing in the formats stock discovery recognises:
 * `data[]` (OpenAI, Anthropic), an enriched `models` object map, or Gemini's
 * `models[]`. The parser is deliberately narrow so malformed fields disappear
 * rather than producing invalid settings.
 */
export function parseListing(body: unknown, api: string): ListedModel[] {
  const models: ListedModel[] = []
  const seen = new Set<string>()
  const add = (model: ListedModel): void => {
    if (model.id.length === 0 || seen.has(model.id)) return
    seen.add(model.id)
    models.push(model)
  }

  if (api === 'google-generative-ai') {
    const listed = isRecord(body) ? body['models'] : undefined
    if (!Array.isArray(listed)) {
      throw new EnrichmentError(
        'the endpoint\'s model listing has no "models" array; enter this provider\'s models by hand',
        502,
        'listing-shape',
      )
    }
    for (const raw of listed) {
      if (!isRecord(raw)) continue
      const methods = raw['supportedGenerationMethods']
      if (Array.isArray(methods) && !methods.includes('generateContent')) continue
      const name = nonEmptyString(raw['name'])
      const id = name?.replace(/^models\//, '')
      if (id === undefined || id.length === 0) continue
      const extras = readExtras(raw)
      add({
        id,
        name: nonEmptyString(raw['displayName']) ?? id,
        ...positiveInteger(raw['inputTokenLimit']) === undefined
          ? {}
          : { contextWindow: positiveInteger(raw['inputTokenLimit']) },
        ...positiveInteger(raw['outputTokenLimit']) === undefined
          ? {}
          : { maxTokens: positiveInteger(raw['outputTokenLimit']) },
        ...extras,
      })
    }
    return models
  }

  const data = isRecord(body) ? body['data'] : undefined
  let listed: Array<{ key?: string; raw: unknown }>
  if (Array.isArray(data)) {
    listed = data.map(raw => ({ raw }))
  } else {
    const map = isRecord(body) ? body['models'] : undefined
    if (!isRecord(map)) {
      throw new EnrichmentError(
        'the endpoint\'s model listing has neither a "data" array nor a "models" object; enter this provider\'s models by hand',
        502,
        'listing-shape',
      )
    }
    listed = Object.entries(map)
      .filter(([, raw]) => isRecord(raw))
      .map(([key, raw]) => ({ key, raw }))
  }

  for (const { key, raw } of listed) {
    if (!isRecord(raw)) continue
    const id = nonEmptyString(key) ?? nonEmptyString(raw['id'])
    if (id === undefined) continue
    const extras = readExtras(raw)
    const name = nonEmptyString(raw['name'])
      ?? nonEmptyString(raw['display_name'])
      ?? nonEmptyString(raw['displayName'])
    add({
      id,
      ...name === undefined ? {} : { name },
      ...readNamedCapacities(raw),
      ...extras,
    })
  }
  return models
}

/** Empty values the schema's projected defaults can produce when no user value exists. */
function isEmptyValue(field: string, value: unknown): boolean {
  if (value === undefined || value === null) return true
  if (field === 'input' && Array.isArray(value) && value.length === 0) return true
  if (field === 'reasoningEfforts' && isRecord(value) && Object.keys(value).length === 0) return true
  return false
}

/** The inputs needed to compare one listing against one provider's user profile. */
export interface BuildPlanInput {
  readonly provider: string
  readonly displayName?: string
  readonly api: string
  readonly baseURL: string
  readonly revision: number
  readonly overwrite: boolean
  readonly configured: unknown
  readonly listing: readonly ListedModel[]
}

/**
 * Compare the endpoint listing to the configured models and return all edits.
 * Missing fields become changes; different existing values are kept as
 * conflicts unless the user asked to overwrite them. Models are matched by id,
 * never added or removed.
 */
export function buildPlan(input: BuildPlanInput): PlanView {
  const profile = isRecord(input.configured) ? input.configured : {}
  const models = Array.isArray(profile['models']) ? profile['models'] : []
  const byId = new Map(input.listing.map(model => [model.id, model]))
  const configuredIds = new Set<string>()
  const matchedCandidates = new Map<string, ListedModel>()
  const missingIds = new Set<string>()
  const changes: ChangeView[] = []
  const conflicts: ChangeView[] = []
  const issues: IssueView[] = []
  let matchedEntries = 0

  const consider = (
    modelIndex: number | undefined,
    modelId: string | undefined,
    field: string,
    current: unknown,
    next: unknown,
  ): void => {
    if (isDeepStrictEqual(current, next)) return
    const change: ChangeView = {
      scope: modelIndex === undefined ? 'provider' : 'model',
      ...modelId === undefined ? {} : { modelId },
      ...modelIndex === undefined ? {} : { modelIndex },
      field,
      current,
      next,
    }
    if (isEmptyValue(field, current) || input.overwrite) changes.push(change)
    else conflicts.push(change)
  }

  for (let index = 0; index < models.length; index += 1) {
    const model = models[index]
    if (!isRecord(model)) continue
    const id = nonEmptyString(model['id'])
    if (id === undefined) continue
    configuredIds.add(id)
    const candidate = byId.get(id)
    if (candidate === undefined) {
      missingIds.add(id)
      continue
    }
    matchedEntries += 1
    matchedCandidates.set(id, candidate)

    if (candidate.name !== undefined) {
      consider(index, id, 'name', model['name'], candidate.name)
    }
    if (candidate.contextWindow !== undefined) {
      consider(index, id, 'contextWindow', model['contextWindow'], candidate.contextWindow)
    }
    if (candidate.maxTokens !== undefined) {
      consider(index, id, 'maxTokens', model['maxTokens'], candidate.maxTokens)
    }
    if (candidate.inputModalities !== undefined) {
      consider(index, id, 'input', model['input'], candidate.inputModalities)
    }
    if (candidate.reasoningLevels !== undefined) {
      const usable = candidate.reasoningLevels.filter(level => level !== 'off')
      if (usable.length > 0) {
        const efforts: Record<string, string | null> = {}
        for (const level of candidate.reasoningLevels) {
          efforts[level] = level === 'off' ? null : level
        }
        consider(index, id, 'reasoningEfforts', model['reasoningEfforts'], efforts)
      }
    }
    if (input.api === 'anthropic-messages' && candidate.compat !== undefined) {
      const currentCompat = isRecord(model['compat']) ? model['compat'] : undefined
      for (const [field, next] of Object.entries(candidate.compat)) {
        if (next === undefined) continue
        consider(index, id, `compat.${field}`, currentCompat?.[field], next)
      }
    }
  }

  const protocolMismatchIds: string[] = []
  const protocolMismatchSupport = new Set<string>()
  for (const candidate of matchedCandidates.values()) {
    if (candidate.invalidInputModalities !== undefined) {
      issues.push({
        kind: 'unknown-input-modality',
        modelId: candidate.id,
        values: candidate.invalidInputModalities,
      })
    }
    if (candidate.invalidReasoningLevels !== undefined) {
      issues.push({
        kind: 'unknown-reasoning-level',
        modelId: candidate.id,
        values: candidate.invalidReasoningLevels,
      })
    }
    if (candidate.reasoningLevels !== undefined
      && !candidate.reasoningLevels.some(level => level !== 'off')) {
      issues.push({ kind: 'no-usable-reasoning-levels', modelId: candidate.id })
    }
    if (candidate.supportedProtocols !== undefined
      && !candidate.supportedProtocols.includes(input.api)) {
      protocolMismatchIds.push(candidate.id)
      for (const supported of candidate.supportedProtocols) protocolMismatchSupport.add(supported)
    }
    if (input.api === 'anthropic-messages' && candidate.unmappedCapabilities !== undefined) {
      for (const capability of candidate.unmappedCapabilities) {
        issues.push({
          kind: 'unmapped-capability',
          modelId: candidate.id,
          field: capability.field,
          value: capability.value,
        })
      }
    }
  }

  const matched = [...matchedCandidates.values()]
  if (matched.length > 0) {
    const everyHasDefault = matched.every(candidate =>
      candidate.defaultReasoningLevel !== undefined
      && candidate.reasoningLevels?.includes(candidate.defaultReasoningLevel) === true)
    if (everyHasDefault) {
      const levels = [...new Set(matched.map(candidate => candidate.defaultReasoningLevel as string))]
      if (levels.length === 1) {
        consider(undefined, undefined, 'reasoning', profile['reasoning'], levels[0])
      } else {
        issues.push({ kind: 'default-reasoning-disagreement', levels })
      }
    }
  }

  if (missingIds.size > 0) {
    issues.push({ kind: 'configured-not-listed', ids: [...missingIds] })
  }
  const listedOnly = [...byId.keys()].filter(id => !configuredIds.has(id)).length
  if (listedOnly > 0) issues.push({ kind: 'listed-not-configured', count: listedOnly })
  if (protocolMismatchIds.length > 0) {
    issues.push({
      kind: 'protocol-mismatch',
      modelIds: protocolMismatchIds,
      api: input.api,
      supported: [...protocolMismatchSupport],
    })
  }

  return {
    provider: input.provider,
    displayName: input.displayName ?? input.provider,
    api: input.api,
    baseURL: input.baseURL,
    revision: input.revision,
    overwrite: input.overwrite,
    counts: {
      configured: models.length,
      listed: input.listing.length,
      matched: matchedEntries,
      notListed: missingIds.size,
      listedOnly,
    },
    changes,
    conflicts,
    issues,
  }
}

/** One `settings.mutate` path operation; the shape `ctx.settings.mutate` takes. */
export interface SettingsPathOp {
  op: 'set'
  path: string[]
  value: unknown
}

/**
 * Turn a plan's changes into path-addressed settings edits against the
 * provider's user-layer subtree. Only touched models are rewritten, so field
 * values the plan did not inspect (compat switches, reasoning info, …) stay.
 */
export function buildMutateOps(
  settingsPath: readonly string[],
  userProfile: unknown,
  plan: PlanView,
): SettingsPathOp[] {
  const profile = isRecord(userProfile) ? userProfile : {}
  const models = Array.isArray(profile['models']) ? structuredClone(profile['models']) : []
  const touched = new Set<number>()
  let nextReasoning: unknown
  let hasReasoning = false

  for (const change of plan.changes) {
    if (change.scope === 'provider') {
      if (change.field === 'reasoning') {
        nextReasoning = change.next
        hasReasoning = true
      }
      continue
    }
    const index = change.modelIndex
    if (index === undefined || index < 0 || index >= models.length) continue
    const model = models[index]
    if (!isRecord(model)) continue
    if (change.field.startsWith('compat.')) {
      const key = change.field.slice('compat.'.length)
      const compat = isRecord(model['compat']) ? { ...model['compat'] } : {}
      compat[key] = change.next
      model['compat'] = compat
    } else {
      model[change.field] = change.next
    }
    touched.add(index)
  }

  const ops: SettingsPathOp[] = []
  for (const index of [...touched].sort((left, right) => left - right)) {
    ops.push({
      op: 'set',
      path: [...settingsPath, 'models', String(index)],
      value: models[index],
    })
  }
  if (hasReasoning) {
    ops.push({ op: 'set', path: [...settingsPath, 'reasoning'], value: nextReasoning })
  }
  return ops
}
