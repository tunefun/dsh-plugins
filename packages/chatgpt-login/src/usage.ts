/**
 * Read the ChatGPT/Codex subscription usage that Codex's own status view shows.
 *
 * DSH's credential store holds pi-ai's OAuth grant for `llm-pi-ai/openai-codex`.
 * This Host-only module reads that grant, refreshes it through the credential
 * seam's serialized `modifyRecord` path when needed, and asks ChatGPT's Codex
 * backend for the account's rate-limit windows. Only whitelisted, non-secret
 * fields become a {@link UsageView}; tokens, account identifiers, e-mail
 * addresses, and raw backend bodies never leave the Host.
 *
 * The usage endpoint (`chatgpt.com/backend-api/wham/usage`) is an internal,
 * undocumented ChatGPT backend used by the Codex client. Its shape may change
 * without notice, so parsing is defensive and failures collapse to stable
 * error codes.
 */
import type { CredentialKey, CredentialProvider, CredentialRecord } from '@deepseek-ai/dsh-credentials'
import {
  isRecord,
  type UsageStatus,
  type UsageView,
  type UsageWindowView,
} from './shared.ts'

/** ChatGPT backend endpoint used by Codex `/status` for the same rate limits. */
export const CODEX_USAGE_URL = 'https://chatgpt.com/backend-api/wham/usage'
const OPENAI_TOKEN_URL = 'https://auth.openai.com/oauth/token'
/** The public OAuth client id pi-ai's openai-codex login uses. */
const OPENAI_CODEX_CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann'
const CODEX_AUTH_CLAIM = 'https://api.openai.com/auth'
const REQUEST_TIMEOUT_MS = 10_000
/** Refresh this long before the stored expiry, as a safety margin. */
const REFRESH_SKEW_MS = 60_000

/** The parts of pi-ai's stored OAuth grant this module needs. */
export interface UsageCredential {
  readonly access: string
  readonly refresh: string
  readonly expires: number
  readonly accountId: string | null
}

/** Anything that prevents a usage snapshot; `code` is safe to return to the UI. */
export class UsageError extends Error {
  readonly code: string

  constructor(code: string) {
    super(code)
    this.name = 'UsageError'
    this.code = code
  }
}

type FetchLike = typeof fetch

function payloadOf(record: CredentialRecord | undefined): Record<string, unknown> | null {
  return record?.kind === 'grant' && isRecord(record.payload) ? record.payload : null
}

/**
 * Read the ChatGPT account id from a Codex access-token JWT.
 * @param access - OAuth access token; never logged or returned.
 * @returns the ChatGPT account id, or null when the token lacks the claim.
 */
export function accountIdFromJwt(access: string): string | null {
  try {
    const part = access.split('.')[1]
    if (part === undefined || part.length === 0) return null
    const decoded: unknown = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'))
    if (!isRecord(decoded)) return null
    const auth = decoded[CODEX_AUTH_CLAIM]
    if (!isRecord(auth)) return null
    const id = auth.chatgpt_account_id
    return typeof id === 'string' && id.length > 0 ? id : null
  } catch {
    return null
  }
}

/**
 * Extract pi-ai's OAuth grant from DSH's generic `grant` record, or null when
 * the record is absent or not an OpenAI Codex OAuth credential.
 * @param record - DSH credential record.
 */
export function usageCredential(record: CredentialRecord | undefined): UsageCredential | null {
  const payload = payloadOf(record)
  if (payload === null || payload.type !== 'oauth') return null
  if (typeof payload.access !== 'string' || payload.access.length === 0) return null
  const access = payload.access
  const refresh = typeof payload.refresh === 'string' ? payload.refresh : ''
  const expires = typeof payload.expires === 'number' && Number.isFinite(payload.expires) ? payload.expires : 0
  const stored = typeof payload.accountId === 'string' && payload.accountId.length > 0 ? payload.accountId : null
  return {
    access,
    refresh,
    expires,
    accountId: accountIdFromJwt(access) ?? stored,
  }
}

/**
 * @param value - wire value, possibly a numeric string.
 * @returns a finite number, or null.
 */
function finiteNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

/**
 * Parse one rate-limit window. The duration, not the primary/secondary slot,
 * names the window; the backend has moved the weekly window into `primary`.
 * @param value - candidate wire window.
 * @param now - current epoch milliseconds, for `reset_after_seconds`.
 * @returns the window view, or null when its required fields are unusable.
 */
function parseWindow(value: unknown, now: number): UsageWindowView | null {
  if (!isRecord(value)) return null
  const used = finiteNumber(value.used_percent)
  const seconds = finiteNumber(value.limit_window_seconds)
  if (used === null || seconds === null || seconds <= 0) return null

  let resetsAt: number | null = null
  const resetAt = finiteNumber(value.reset_at)
  const resetAfter = finiteNumber(value.reset_after_seconds)
  if (resetAt !== null && resetAt > 0) {
    resetsAt = Math.round(resetAt * 1000)
  } else if (resetAfter !== null && resetAfter >= 0) {
    resetsAt = Math.round(now + resetAfter * 1000)
  }

  return {
    usedPercent: Math.min(100, Math.max(0, used)),
    windowSeconds: seconds,
    resetsAt,
  }
}

/** The whitelisted facts parsed from ChatGPT's usage response. */
export interface ParsedCodexUsage {
  readonly plan: string | null
  readonly windows: readonly UsageWindowView[]
  readonly limitReached: boolean
}

/**
 * Parse the parts of the usage response the account panel shows. Unknown and
 * additionally metered limit kinds are ignored; only the main rate limit is
 * rendered.
 * @param value - parsed JSON body.
 * @param now - current epoch milliseconds.
 * @returns parsed usage, or null when the body is not a usage response.
 */
export function parseCodexUsage(value: unknown, now: number): ParsedCodexUsage | null {
  if (!isRecord(value)) return null
  const plan = typeof value.plan_type === 'string'
    ? value.plan_type.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 40) || null
    : null
  const hasRateLimit = Object.prototype.hasOwnProperty.call(value, 'rate_limit')
  if (!hasRateLimit && plan === null) return null
  const rateLimit = isRecord(value.rate_limit) ? value.rate_limit : null

  const windows: UsageWindowView[] = []
  if (rateLimit !== null) {
    windows.push(...[parseWindow(rateLimit.primary_window, now), parseWindow(rateLimit.secondary_window, now)]
      .filter((window): window is UsageWindowView => window !== null))
    windows.sort((left, right) => left.windowSeconds - right.windowSeconds)
  }

  return {
    plan,
    windows,
    limitReached: rateLimit?.limit_reached === true,
  }
}

function usageError(code: string, fetchedAt: number): UsageView {
  return { status: 'error', plan: null, windows: [], limitReached: false, fetchedAt, errorCode: code }
}

function usageStatus(status: UsageStatus, fetchedAt: number, errorCode: string | null): UsageView {
  return { status, plan: null, windows: [], limitReached: false, fetchedAt, errorCode }
}

/** @returns whether the stored grant needs a refresh before use. */
function needsRefresh(credential: UsageCredential, now: number): boolean {
  return credential.expires <= now + REFRESH_SKEW_MS || credential.accountId === null
}

/** @returns headers compatible with the Codex backend request that pi-ai sends. */
function usageHeaders(credential: UsageCredential): Record<string, string> {
  return {
    accept: 'application/json',
    authorization: `Bearer ${credential.access}`,
    'chatgpt-account-id': credential.accountId ?? '',
    // Codex expects an originator on every request; pi-ai sends "pi" for the
    // same account's model calls. The usage endpoint needs no other identity.
    originator: 'pi',
    'user-agent': 'pi',
  }
}

async function fetchUsageResponse(fetchImpl: FetchLike, credential: UsageCredential): Promise<Response> {
  try {
    return await fetchImpl(CODEX_USAGE_URL, {
      method: 'GET',
      headers: usageHeaders(credential),
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch {
    throw new UsageError('usage-network')
  }
}

interface TokenFields {
  readonly access: string
  readonly refresh: string
  readonly expiresIn: number
}

function parseTokenResponse(value: unknown): TokenFields | null {
  if (!isRecord(value)) return null
  if (typeof value.access_token !== 'string' || value.access_token.length === 0) return null
  if (typeof value.refresh_token !== 'string' || value.refresh_token.length === 0) return null
  const expiresIn = finiteNumber(value.expires_in)
  if (expiresIn === null || expiresIn <= 0) return null
  return { access: value.access_token, refresh: value.refresh_token, expiresIn }
}

async function requestTokenRefresh(fetchImpl: FetchLike, refreshToken: string): Promise<TokenFields> {
  let response: Response
  try {
    response = await fetchImpl(OPENAI_TOKEN_URL, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: OPENAI_CODEX_CLIENT_ID,
      }).toString(),
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch {
    throw new UsageError('usage-refresh-failed')
  }
  if (!response.ok) throw new UsageError('usage-refresh-failed')
  let body: unknown
  try {
    body = await response.json()
  } catch {
    throw new UsageError('usage-refresh-failed')
  }
  const token = parseTokenResponse(body)
  if (token === null) throw new UsageError('usage-refresh-failed')
  return token
}

type UsageCredentialStore = Pick<CredentialProvider, 'readRecord' | 'modifyRecord'>

/**
 * Refresh the grant under the credential seam's per-record lock. The callback
 * re-checks the freshest record, so a token another caller rotated while this
 * request waited is reused rather than rotated a second time.
 * @param credentials - DSH credential provider.
 * @param key - the OpenAI Codex record.
 * @param fetchImpl - fetch implementation.
 * @param now - clock in epoch milliseconds.
 * @param force - refresh even when the stored expiry still looks valid.
 * @returns the freshest usable credential, or null.
 */
async function refreshUsageCredential(
  credentials: UsageCredentialStore,
  key: CredentialKey,
  fetchImpl: FetchLike,
  now: () => number,
  force: boolean,
): Promise<UsageCredential | null> {
  const updated = await credentials.modifyRecord(key, async (current) => {
    const existing = usageCredential(current)
    if (existing === null || existing.refresh.length === 0) return undefined
    if (!force && !needsRefresh(existing, now())) return undefined
    const token = await requestTokenRefresh(fetchImpl, existing.refresh)
    const accountId = accountIdFromJwt(token.access) ?? existing.accountId
    if (accountId === null) throw new UsageError('usage-refresh-failed')
    return {
      kind: 'grant',
      payload: {
        ...(payloadOf(current) ?? {}),
        type: 'oauth',
        access: token.access,
        refresh: token.refresh,
        expires: now() + token.expiresIn * 1000,
        accountId,
      },
    }
  })
  return usageCredential(updated)
}

function httpStatusError(status: number): string {
  if (status === 401 || status === 403) return 'usage-unauthorized'
  if (status === 429) return 'usage-rate-limited'
  return 'usage-http'
}

export interface CodexUsageDeps {
  readonly credentials: UsageCredentialStore
  readonly key: CredentialKey
  readonly fetch?: FetchLike
  readonly now?: () => number
}

/**
 * Read the current ChatGPT subscription usage. Never throws for an expected
 * auth/network/response failure; those return a UsageView with a stable code.
 * @param deps - credential store, key, and optional fetch/clock overrides.
 * @returns whitelisted usage view for the browser.
 */
export async function readCodexUsage(deps: CodexUsageDeps): Promise<UsageView> {
  const now = deps.now ?? (() => Date.now())
  const fetchImpl = deps.fetch ?? fetch

  try {
    let record: CredentialRecord | undefined
    try {
      record = await deps.credentials.readRecord(deps.key)
    } catch {
      return usageError('usage-read-failed', now())
    }
    if (record === undefined) return usageStatus('signed-out', now(), 'usage-signed-out')
    let credential = usageCredential(record)
    if (credential === null) return usageStatus('unavailable', now(), 'usage-unavailable')

    if (credential.refresh.length > 0 && needsRefresh(credential, now())) {
      credential = await refreshUsageCredential(deps.credentials, deps.key, fetchImpl, now, false)
      if (credential === null) return usageError('usage-refresh-failed', now())
    }
    if (credential.accountId === null) return usageError('usage-unavailable', now())

    let response = await fetchUsageResponse(fetchImpl, credential)
    if ((response.status === 401 || response.status === 403) && credential.refresh.length > 0) {
      const refreshed = await refreshUsageCredential(deps.credentials, deps.key, fetchImpl, now, true)
      if (refreshed === null) return usageError('usage-refresh-failed', now())
      credential = refreshed
      if (credential.accountId === null) return usageError('usage-unavailable', now())
      response = await fetchUsageResponse(fetchImpl, credential)
    }
    if (!response.ok) return usageError(httpStatusError(response.status), now())

    let body: unknown
    try {
      body = await response.json()
    } catch {
      return usageError('usage-invalid-response', now())
    }
    const parsed = parseCodexUsage(body, now())
    if (parsed === null) return usageError('usage-invalid-response', now())

    return {
      status: 'ready',
      plan: parsed.plan,
      windows: parsed.windows,
      limitReached: parsed.limitReached,
      fetchedAt: now(),
      errorCode: null,
    }
  } catch (error) {
    return usageError(error instanceof UsageError ? error.code : 'usage-error', now())
  }
}
