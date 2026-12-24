/**
 * Host half of the provider metadata bundle.
 *
 * The browser panel never sees a provider credential. It asks these
 * owner-only routes to list eligible custom pi-ai providers, preview the
 * metadata a provider's own /v1/models endpoint advertises, and apply the
 * previewed fields to the profile's user layer. All reads and writes go
 * through the existing settings and llm services, so the normal schema
 * validation and revision checks still apply.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createHash } from 'node:crypto'
import {
  APPLY_ROUTE,
  PREVIEW_ROUTE,
  PROVIDERS_ROUTE,
  type PlanView,
  type ProviderCandidate,
} from './shared.ts'
import {
  EnrichmentError,
  SETTINGS_NS,
  SUPPORTED_PROTOCOLS,
  buildMutateOps,
  buildPlan,
  isRecord,
  listingUrl,
  parseListing,
  type ListedModel,
  type SettingsPathOp,
  type SupportedProtocol,
} from './core.ts'

/** Services this host half waits for; the web routes mount separately when a server exists. */
export const inject = ['settings', 'llm']

const MAX_RESPONSE_BYTES = 4 * 1024 * 1024
const MAX_REQUEST_BYTES = 64 * 1024
const DISCOVERY_TIMEOUT_MS = 30_000

/** Stable digest of everything the user saw in a preview. */
function planDigest(plan: PlanView): string {
  return createHash('sha256').update(JSON.stringify(plan)).digest('hex')
}

/** Readable failure for an HTTP client; never includes a credential. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  if (res.writableEnded) return
  try {
    res.statusCode = status
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.setHeader('cache-control', 'no-store')
    res.end(JSON.stringify(payload))
  } catch {
    // The connection is already gone; there is nothing left to report on.
  }
}

function sendMethodNotAllowed(res: ServerResponse, allow: 'GET' | 'POST'): void {
  res.statusCode = 405
  res.setHeader('allow', allow)
  res.end()
}

function sendFailure(ctx: any, res: ServerResponse, error: unknown): void {
  if (error instanceof EnrichmentError) {
    sendJson(res, error.status, { ok: false, code: error.code, message: error.message })
    return
  }
  try {
    ctx.logger?.warn?.('custom-model-metadata-enrich: request failed: %s', messageOf(error))
  } catch {
    // Logging is best-effort; the composed error response is what matters.
  }
  sendJson(res, 500, { ok: false, code: 'internal', message: messageOf(error) })
}

/** Every route is a user configuration action; non-owner peers may not read or write it. */
function requireOwner(peer: any, res: ServerResponse): boolean {
  if (peer?.principal?.kind === 'owner') return true
  sendJson(res, 403, { ok: false, code: 'forbidden', message: 'owner access required' })
  return false
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

function getPath(root: unknown, path: readonly string[]): unknown {
  let current = root
  for (const key of path) {
    if (!isRecord(current)) return undefined
    current = current[key]
  }
  return current
}

function hasJsonContentType(req: IncomingMessage): boolean {
  const essence = String(req.headers['content-type']).split(';', 1)[0]?.trim().toLowerCase()
  return essence === 'application/json'
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  if (!hasJsonContentType(req)) {
    throw new EnrichmentError('content-type must be application/json', 415, 'unsupported-media-type')
  }
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.byteLength
    if (size > MAX_REQUEST_BYTES) {
      throw new EnrichmentError('request body is too large', 413, 'payload-too-large')
    }
    chunks.push(chunk)
  }
  let text: string
  try {
    text = Buffer.concat(chunks, size).toString('utf8')
  } catch {
    throw new EnrichmentError('request body could not be read', 400, 'bad-request')
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new EnrichmentError('request body must be JSON', 400, 'bad-request')
  }
  if (!isRecord(parsed)) {
    throw new EnrichmentError('request body must be a JSON object', 400, 'bad-request')
  }
  return parsed
}

function requireProviderField(body: Record<string, unknown>): string {
  const provider = body['provider']
  if (typeof provider !== 'string' || provider.length === 0) {
    throw new EnrichmentError('"provider" must be a non-empty string', 400, 'bad-request')
  }
  return provider
}

function requireBooleanField(body: Record<string, unknown>, key: string): boolean {
  const value = body[key]
  if (value === undefined) return false
  if (typeof value !== 'boolean') {
    throw new EnrichmentError(`"${key}" must be a boolean`, 400, 'bad-request')
  }
  return value
}

function requireRevisionField(body: Record<string, unknown>): number {
  const value = body['expectedRevision']
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new EnrichmentError('"expectedRevision" must be a non-negative integer', 400, 'bad-request')
  }
  return value
}

/** One directory entry this plugin has resolved to a user-owned pi-ai profile. */
interface ResolvedProvider {
  readonly entry: any
  readonly descriptor: any
  readonly settingsPath: readonly string[]
  readonly userProfile: Record<string, unknown>
  readonly effectiveProfile: Record<string, unknown>
  readonly api: SupportedProtocol
  readonly baseURL: string
  readonly headers: Record<string, string>
  readonly apiKey: string | undefined
}

function requireDescriptor(ctx: any, ns: string): any {
  const descriptors = ctx.settings.describe()
  const descriptor = Array.isArray(descriptors) ? descriptors.find((item: any) => item?.ns === ns) : undefined
  if (descriptor === undefined) {
    throw new EnrichmentError(`the settings namespace "${ns}" is not available in this profile`, 400, 'settings-unavailable')
  }
  return descriptor
}

function resolveDirectoryEntry(ctx: any, provider: string): any {
  const entries = ctx.llm.listConfigurableProviders()
  const entry = Array.isArray(entries)
    ? entries.find((item: any) => item?.provider === provider && item?.settingsNs === SETTINGS_NS)
    : undefined
  if (entry === undefined) {
    throw new EnrichmentError(`no custom pi-ai provider named "${provider}" is declared in this profile`, 404, 'provider-not-found')
  }
  if (entry.declared !== true) {
    throw new EnrichmentError(`"${provider}" is a built-in pi-ai provider; only custom providers are handled`, 400, 'provider-not-custom')
  }
  return entry
}

/** Resolve the key through the same credential seam the adapter uses; never log or return it. */
async function resolveApiKey(ctx: any, rawRef: unknown, provider: string): Promise<string | undefined> {
  if (rawRef === undefined || rawRef === null) return undefined
  if (typeof rawRef !== 'string') {
    throw new EnrichmentError(`provider "${provider}" has a non-string apiKeyEnv`, 400, 'invalid-credential')
  }
  if (rawRef.length === 0) return undefined
  let value: unknown
  const credentials = ctx.get('credentials')
  if (credentials !== undefined && typeof credentials.resolve === 'function') {
    const hit = await credentials.resolve(rawRef)
    value = typeof hit === 'string' ? hit : hit?.value
  } else {
    value = process.env[rawRef]
  }
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new EnrichmentError(
      `no credential is set for "${rawRef}"; save the provider key in Settings → Models or export it, then retry`,
      400,
      'missing-credential',
    )
  }
  const normalized = value.trim()
  if (/[\u0000-\u001f\u007f]/.test(normalized)) {
    throw new EnrichmentError(
      `the credential resolved from "${rawRef}" contains characters no HTTP header can carry`,
      400,
      'invalid-credential',
    )
  }
  return normalized
}

async function resolveProvider(ctx: any, provider: string): Promise<ResolvedProvider> {
  const entry = resolveDirectoryEntry(ctx, provider)
  const descriptor = requireDescriptor(ctx, entry.settingsNs)
  const settingsPath = Array.isArray(entry.settingsPath) ? entry.settingsPath.map(String) : []
  const userProfile = getPath(descriptor.user, settingsPath)
  if (!isRecord(userProfile)) {
    throw new EnrichmentError(
      `provider "${provider}" is not declared in this profile's user settings; deployment-owned providers are left untouched`,
      400,
      'provider-not-user-owned',
    )
  }
  const effectiveProfile = getPath(descriptor.value, settingsPath)
  if (!isRecord(effectiveProfile)) {
    throw new EnrichmentError(`provider "${provider}" has no resolved profile`, 400, 'provider-profile-unavailable')
  }
  const api = effectiveProfile['api']
  if (typeof api !== 'string' || !(SUPPORTED_PROTOCOLS as readonly string[]).includes(api)) {
    throw new EnrichmentError(
      `provider "${provider}" does not use a supported custom API protocol (one of ${SUPPORTED_PROTOCOLS.join(', ')})`,
      400,
      'unsupported-protocol',
    )
  }
  const baseURL = effectiveProfile['baseURL']
  if (typeof baseURL !== 'string' || !isHttpUrl(baseURL)) {
    throw new EnrichmentError(`provider "${provider}" has no valid HTTP(S) baseURL`, 400, 'missing-base-url')
  }
  const userModels = userProfile['models']
  if (!Array.isArray(userModels) || userModels.length === 0) {
    throw new EnrichmentError(
      `provider "${provider}" has no configured models; add at least one model in Settings → Models first`,
      400,
      'no-models',
    )
  }
  const headers: Record<string, string> = {}
  const rawHeaders = effectiveProfile['headers']
  if (isRecord(rawHeaders)) {
    for (const [name, value] of Object.entries(rawHeaders)) {
      if (typeof value === 'string') headers[name] = value
    }
  }
  const apiKey = await resolveApiKey(ctx, effectiveProfile['apiKeyEnv'], provider)
  return {
    entry,
    descriptor,
    settingsPath,
    userProfile,
    effectiveProfile,
    api: api as SupportedProtocol,
    baseURL,
    headers,
    apiKey,
  }
}

/**
 * List user-declared custom pi-ai providers that have everything a probe
 * needs. No secrets, resolved headers, or raw profiles cross the wire.
 */
function listCandidateProviders(ctx: any): ProviderCandidate[] {
  const entries = ctx.llm.listConfigurableProviders()
  const descriptors = ctx.settings.describe()
  const byNs = new Map<string, any>(
    Array.isArray(descriptors) ? descriptors.map((item: any) => [item?.ns, item]) : [],
  )
  const candidates: ProviderCandidate[] = []
  if (!Array.isArray(entries)) return candidates
  for (const entry of entries) {
    if (entry?.settingsNs !== SETTINGS_NS || entry?.declared !== true) continue
    const descriptor = byNs.get(entry.settingsNs)
    if (descriptor === undefined) continue
    const settingsPath: string[] = Array.isArray(entry.settingsPath) ? entry.settingsPath.map(String) : []
    const userProfile = getPath(descriptor.user, settingsPath)
    if (!isRecord(userProfile)) continue
    const effectiveProfile = getPath(descriptor.value, settingsPath)
    if (!isRecord(effectiveProfile)) continue
    const api = effectiveProfile['api']
    const baseURL = effectiveProfile['baseURL']
    const models = userProfile['models']
    if (typeof api !== 'string' || !(SUPPORTED_PROTOCOLS as readonly string[]).includes(api)) continue
    if (typeof baseURL !== 'string' || !isHttpUrl(baseURL)) continue
    if (!Array.isArray(models) || models.length === 0) continue
    candidates.push({
      provider: entry.provider,
      displayName: typeof entry.displayName === 'string' && entry.displayName.length > 0
        ? entry.displayName
        : entry.provider,
      api,
      baseURL,
      modelCount: models.length,
    })
  }
  return candidates.sort((left, right) => left.provider.localeCompare(right.provider))
}

/** Read a response body with a byte budget enforced on the stream, not just Content-Length. */
async function readBoundedResponse(response: Response, url: string): Promise<string> {
  const oversized = (): EnrichmentError =>
    new EnrichmentError(`${url} answered with more than ${MAX_RESPONSE_BYTES} bytes`, 502, 'discovery-failed')
  const declared = Number(response.headers.get('content-length') ?? Number.NaN)
  if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) {
    await response.body?.cancel().catch(() => {})
    throw oversized()
  }
  if (response.body === null) return ''
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > MAX_RESPONSE_BYTES) throw oversized()
      chunks.push(value)
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  const body = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder().decode(body)
}

function fetchFailure(url: string, error: unknown): EnrichmentError {
  if (error instanceof EnrichmentError) return error
  const name = isRecord(error) ? error['name'] : undefined
  if (name === 'TimeoutError') {
    return new EnrichmentError(`timed out after ${DISCOVERY_TIMEOUT_MS / 1000}s while reading ${url}`, 504, 'discovery-timeout')
  }
  const cause = isRecord(error) && isRecord(error['cause']) ? error['cause'] : undefined
  const code = cause !== undefined && typeof cause['code'] === 'string' ? ` (${cause['code']})` : ''
  return new EnrichmentError(`could not reach ${url}: ${messageOf(error)}${code}`, 502, 'discovery-failed')
}

async function fetchListing(
  resolved: ResolvedProvider,
  signal?: AbortSignal,
): Promise<ListedModel[]> {
  const url = listingUrl(resolved.baseURL, resolved.api)
  let headers: Headers
  try {
    headers = new Headers(resolved.headers)
  } catch (error) {
    throw new EnrichmentError(`provider "${resolved.entry.provider}" has invalid request headers: ${messageOf(error)}`, 400, 'invalid-headers')
  }
  headers.set('accept', 'application/json')
  if (resolved.api === 'anthropic-messages') {
    headers.set('anthropic-version', '2023-06-01')
    if (resolved.apiKey !== undefined) headers.set('x-api-key', resolved.apiKey)
  } else if (resolved.api === 'google-generative-ai') {
    if (resolved.apiKey !== undefined) headers.set('x-goog-api-key', resolved.apiKey)
  } else if (resolved.apiKey !== undefined) {
    headers.set('authorization', `Bearer ${resolved.apiKey}`)
  }

  const timeout = AbortSignal.timeout(DISCOVERY_TIMEOUT_MS)
  let response: Response
  try {
    response = await fetch(url, {
      method: 'GET',
      headers,
      signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
    })
  } catch (error) {
    if (signal?.aborted) {
      throw new EnrichmentError('model metadata request was aborted', 499, 'aborted')
    }
    throw fetchFailure(url, error)
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {})
    const hint = response.status === 401 || response.status === 403 ? '; check the API key' : ''
    throw new EnrichmentError(`${url} answered ${response.status}${hint}`, 502, 'discovery-failed')
  }
  let text: string
  try {
    text = await readBoundedResponse(response, url)
  } catch (error) {
    if (signal?.aborted) {
      throw new EnrichmentError('model metadata request was aborted', 499, 'aborted')
    }
    throw fetchFailure(url, error)
  }
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    throw new EnrichmentError(`${url} did not answer with JSON`, 502, 'discovery-failed')
  }
  try {
    return parseListing(body, resolved.api)
  } catch (error) {
    if (error instanceof EnrichmentError) throw error
    throw new EnrichmentError(`could not read the model listing from ${url}: ${messageOf(error)}`, 502, 'discovery-failed')
  }
}

async function computePlan(ctx: any, provider: string, overwrite: boolean): Promise<{
  resolved: ResolvedProvider
  plan: PlanView
}> {
  const resolved = await resolveProvider(ctx, provider)
  const listing = await fetchListing(resolved)
  const plan = buildPlan({
    provider,
    displayName: typeof resolved.entry.displayName === 'string' ? resolved.entry.displayName : provider,
    api: resolved.api,
    baseURL: resolved.baseURL,
    revision: resolved.descriptor.revision,
    overwrite,
    configured: resolved.userProfile,
    listing,
  })
  return { resolved, plan }
}

async function handleProviders(ctx: any, req: IncomingMessage, res: ServerResponse, peer: any): Promise<void> {
  if (!requireOwner(peer, res)) return
  if (req.method !== 'GET') {
    sendMethodNotAllowed(res, 'GET')
    return
  }
  try {
    sendJson(res, 200, { ok: true, providers: listCandidateProviders(ctx) })
  } catch (error) {
    sendFailure(ctx, res, error)
  }
}

async function handlePreview(ctx: any, req: IncomingMessage, res: ServerResponse, peer: any): Promise<void> {
  if (!requireOwner(peer, res)) return
  if (req.method !== 'POST') {
    sendMethodNotAllowed(res, 'POST')
    return
  }
  try {
    const body = await readJsonBody(req)
    const provider = requireProviderField(body)
    const overwrite = requireBooleanField(body, 'overwrite')
    const { plan } = await computePlan(ctx, provider, overwrite)
    sendJson(res, 200, { ok: true, plan: { ...plan, digest: planDigest(plan) } })
  } catch (error) {
    sendFailure(ctx, res, error)
  }
}

async function handleApply(ctx: any, req: IncomingMessage, res: ServerResponse, peer: any): Promise<void> {
  if (!requireOwner(peer, res)) return
  if (req.method !== 'POST') {
    sendMethodNotAllowed(res, 'POST')
    return
  }
  try {
    const body = await readJsonBody(req)
    const provider = requireProviderField(body)
    const overwrite = requireBooleanField(body, 'overwrite')
    const expectedRevision = requireRevisionField(body)
    const expectedDigest = body['expectedDigest']
    if (typeof expectedDigest !== 'string' || expectedDigest.length === 0) {
      throw new EnrichmentError('"expectedDigest" must be a non-empty string', 400, 'bad-request')
    }

    const resolved = await resolveProvider(ctx, provider)
    if (resolved.descriptor.revision !== expectedRevision) {
      throw new EnrichmentError(
        'the provider settings changed after the preview; preview again before applying',
        409,
        'conflict',
      )
    }

    const listing = await fetchListing(resolved)
    const plan = buildPlan({
      provider,
      displayName: typeof resolved.entry.displayName === 'string' ? resolved.entry.displayName : provider,
      api: resolved.api,
      baseURL: resolved.baseURL,
      revision: resolved.descriptor.revision,
      overwrite,
      configured: resolved.userProfile,
      listing,
    })
    const digest = planDigest(plan)
    if (digest !== expectedDigest) {
      throw new EnrichmentError(
        'the endpoint metadata changed after the preview; preview again before applying',
        409,
        'preview-stale',
      )
    }
    if (plan.changes.length === 0) {
      sendJson(res, 200, { ok: true, applied: false, plan: { ...plan, digest } })
      return
    }

    const ops: SettingsPathOp[] = buildMutateOps(resolved.settingsPath, resolved.userProfile, plan)
    if (ops.length === 0) {
      throw new EnrichmentError('no settings edits could be derived from the preview', 500, 'internal')
    }
    try {
      await ctx.settings.mutate(resolved.entry.settingsNs, ops, resolved.descriptor.revision)
    } catch (error) {
      const code = isRecord(error) ? error['code'] : undefined
      if (code === 'SETTINGS_CONFLICT') {
        throw new EnrichmentError(
          'the provider settings changed after the preview; preview again before applying',
          409,
          'conflict',
        )
      }
      throw new EnrichmentError(
        `the settings service refused the metadata change: ${messageOf(error)}`,
        400,
        'settings-rejected',
      )
    }
    sendJson(res, 200, { ok: true, applied: true, plan: { ...plan, digest } })
  } catch (error) {
    sendFailure(ctx, res, error)
  }
}

function registerRoutes(webCtx: any, ctx: any): void {
  webCtx.effect(
    () => webCtx.webServer.register({
      kind: 'exact',
      auth: 'required',
      path: PROVIDERS_ROUTE,
      handler: (req: IncomingMessage, res: ServerResponse, peer: any) => handleProviders(ctx, req, res, peer),
    }),
    'custom-model-metadata-enrich: GET providers',
  )
  webCtx.effect(
    () => webCtx.webServer.register({
      kind: 'exact',
      auth: 'required',
      path: PREVIEW_ROUTE,
      handler: (req: IncomingMessage, res: ServerResponse, peer: any) => handlePreview(ctx, req, res, peer),
    }),
    'custom-model-metadata-enrich: POST preview',
  )
  webCtx.effect(
    () => webCtx.webServer.register({
      kind: 'exact',
      auth: 'required',
      path: APPLY_ROUTE,
      handler: (req: IncomingMessage, res: ServerResponse, peer: any) => handleApply(ctx, req, res, peer),
    }),
    'custom-model-metadata-enrich: POST apply',
  )
}

/**
 * Mount the routes alongside the first available web server. Without a web
 * server the plugin stays idle rather than failing a headless composition.
 */
export function apply(ctx: any): void {
  ctx.inject(['webServer'], (webCtx: any) => registerRoutes(webCtx, ctx))
}
