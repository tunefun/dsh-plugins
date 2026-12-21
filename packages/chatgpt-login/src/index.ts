/**
 * Host half of the ChatGPT Plus login plugin.
 *
 * The shipped `llm-pi-ai` adapter already registers an authorization flow for
 * the OpenAI Codex provider (credential record `llm-pi-ai/openai-codex`), but
 * this DSH release has no surface that starts that flow. This plugin adds a
 * small owner-only JSON API under `/chatgpt-login` that:
 *
 * - starts the existing flow and relays its notices/prompts to the browser;
 * - feeds the user's answers back into the running flow;
 * - cancels an attempt; and
 * - deletes the stored credential on sign-out; and
 * - reports ChatGPT/Codex subscription usage read with the stored grant.
 *
 * The credential itself is written by the authorization seam through the
 * existing pi-ai flow — this plugin never reads, copies, or returns a token.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type {
  AuthorizationInteraction,
  AuthorizationNotice,
  AuthorizationPrompt,
} from '@deepseek-ai/dsh-authorization'
import type {
  CredentialKey,
  CredentialRecord,
  CredentialRecordInfo,
} from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-llm'
import {
  CREDENTIAL_KEY,
  PROVIDER,
  ROUTE_PREFIX,
  isRecord,
  type AttemptStatus,
  type AttemptView,
  type CredentialView,
  type FlowMethod,
  type FlowView,
  type LoginState,
  type PromptOptionView,
  type PromptView,
  type UsageView,
} from './shared.ts'
import { readCodexUsage } from './usage.ts'

/** Services this surface needs. `llm` is read for the provider's live state. */
export const inject = ['webServer', 'authorization', 'credentials', 'llm']

/** The credential record the pi-ai adapter owns for the OpenAI Codex route. */
const KEY = CREDENTIAL_KEY as CredentialKey
/** An abandoned flow must not keep the authorization key held forever. */
const LOGIN_TIMEOUT_MS = 15 * 60 * 1000
const MAX_BODY_BYTES = 16 * 1024
const MAX_VALUE_LENGTH = 16 * 1024
const MAX_TEXT_LENGTH = 2000
/** How long a successful usage snapshot is reused before asking ChatGPT again. */
const USAGE_CACHE_MS = 60_000

/** A failure this API reports as a normal JSON error response. */
class HttpError extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.code = code
  }
}

/** The non-secret fields of an AuthorizationNotice the browser renders. */
interface PublicNotice {
  readonly message: string
  readonly url?: string
  readonly code?: string
}

/** One attempt this plugin currently knows about; chapter state plus its timer. */
interface LoginAttempt {
  readonly id: string
  status: AttemptStatus
  readonly startedAt: number
  message: string | null
  authUrl: string | null
  code: string | null
  error: string | null
  prompt: PromptView | null
  timer: ReturnType<typeof setTimeout> | undefined
}

/** A prompt the flow has asked and the browser has not answered yet. */
interface PendingPrompt {
  readonly id: string
  readonly current: LoginAttempt
  answer(value: string): void
  fail(error: Error): void
}

type RouteMethod = 'GET' | 'POST'
type RouteRunner = (body: Record<string, unknown>) => Promise<LoginState>

interface RouteSpec {
  readonly method: RouteMethod
  readonly suffix: string
  readonly run: RouteRunner
}

/**
 * @param value - candidate string.
 * @returns the string, or an empty string.
 */
function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/**
 * @param value - candidate message.
 * @param max - bound in UTF-16 code units.
 * @returns text safe to hand to the UI.
 */
function bounded(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}…` : value
}

/**
 * Only a stable upper-case code crosses to the browser. Library failures can
 * embed whole token responses in their message (pi-ai's OAuth code does this
 * for malformed token replies), so no raw error text is ever returned.
 * @param error - anything thrown by an authorization/library call.
 * @returns a stable, non-secret code.
 */
function errorCodeOf(error: unknown): string {
  const code = isRecord(error) ? error.code : undefined
  return typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,64}$/.test(code) ? code : 'SIGNIN_FAILED'
}

/**
 * Project a flow notice to the three fields the browser renders. Never copy
 * arbitrary notice properties: the seam's vocabulary is intentionally small.
 * @param notice - AuthorizationNotice supplied by the flow.
 * @returns public shape.
 */
function publicNotice(notice: AuthorizationNotice): PublicNotice {
  return {
    message: bounded(notice.message, MAX_TEXT_LENGTH),
    ...(typeof notice.url === 'string' && notice.url.length > 0 ? { url: bounded(notice.url, 4096) } : {}),
    ...(typeof notice.code === 'string' && notice.code.length > 0 ? { code: bounded(notice.code, 256) } : {}),
  }
}

/**
 * Project an AuthorizationPrompt without its AbortSignal (not JSON-safe). The
 * browser only needs to know what to show and which option ids are valid.
 * @param prompt - AuthorizationPrompt supplied by the flow.
 * @param id - id assigned to this occurrence by the host.
 * @returns JSON-safe prompt.
 */
function publicPrompt(prompt: AuthorizationPrompt, id: string): PromptView {
  const base = { id, kind: prompt.kind, message: bounded(prompt.message, MAX_TEXT_LENGTH) }
  if (prompt.kind === 'select') {
    const options: PromptOptionView[] = []
    for (const option of prompt.options) {
      const optionId = text(option.id)
      if (optionId.length === 0) continue
      options.push({
        id: bounded(optionId, 256),
        label: bounded(option.label, 512),
        ...(typeof option.description === 'string' && option.description.length > 0
          ? { description: bounded(option.description, 1024) }
          : {}),
      })
    }
    return { ...base, options }
  }
  return {
    ...base,
    ...(typeof prompt.placeholder === 'string' && prompt.placeholder.length > 0
      ? { placeholder: bounded(prompt.placeholder, 512) }
      : {}),
  }
}

/**
 * Write one JSON response. Everything the credential surface answers is live
 * and owner-scoped, so no response may be cached.
 * @param res - response.
 * @param status - status code.
 * @param payload - JSON-serialisable value.
 */
function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.setHeader('x-content-type-options', 'nosniff')
  res.end(JSON.stringify(payload))
}

/**
 * Read a small JSON body; an empty body is `{}`.
 * @param req - request.
 * @returns parsed body.
 */
async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buffer.length
    if (size > MAX_BODY_BYTES) {
      throw new HttpError(413, 'body-too-large', 'The request body is too large.')
    }
    chunks.push(buffer)
  }
  if (size === 0) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new HttpError(400, 'invalid-json', 'The request body is not valid JSON.')
  }
  if (!isRecord(parsed)) {
    throw new HttpError(400, 'invalid-body', 'The request body must be a JSON object.')
  }
  return parsed
}

/**
 * Read the finite numeric expiry stored in a grant record without trusting or
 * exposing the rest of the opaque pi-ai payload.
 * @param record - stored credential record, if any.
 * @returns expiry in epoch milliseconds, or null when absent/unusable.
 */
function expiryOf(record: CredentialRecord | undefined): number | null {
  if (record?.kind !== 'grant' || !isRecord(record.payload)) return null
  const expires = record.payload.expires
  return typeof expires === 'number' && Number.isFinite(expires) ? expires : null
}

/**
 * Register the owner-only login API on the composition's WebServer.
 * @param ctx - host plugin context.
 */
export function apply(ctx: Context): void {
  let attemptSequence = 0
  let promptSequence = 0
  /** The at-most-one authorization attempt this surface currently knows. */
  let attempt: LoginAttempt | null = null
  /** The prompt the running flow is waiting for, if any. */
  let pending: PendingPrompt | null = null
  /** The deadline handle of the running attempt, if any. */
  let activeTimer: ReturnType<typeof setTimeout> | undefined
  /** Tie-breaker for snapshots created in the same millisecond. */
  let snapshotSequence = 0
  /** Last successful usage read, reused briefly; failures are never cached. */
  let usageCache: { readonly at: number; readonly value: UsageView } | null = null

  /**
   * Read the live AuthorizationEntry for our credential record without
   * assuming the pi-ai adapter is mounted.
   */
  function flowOf(): FlowView {
    try {
      const entry = ctx.authorization.describe(KEY)
      if (entry === undefined) {
        return { available: false, label: null, methods: [], inFlight: false }
      }
      const methods: FlowMethod[] = entry.methods
        .map(method => ({ id: text(method.id), label: text(method.label) }))
        .filter(method => method.id.length > 0)
      return { available: true, label: text(entry.label), methods, inFlight: entry.inFlight === true }
    } catch {
      return { available: false, label: null, methods: [], inFlight: false }
    }
  }

  /** @returns whether the OpenAI Codex route is live. */
  function providerReady(): boolean {
    try {
      return ctx.llm.listProviders().some(provider => provider.id === PROVIDER)
    } catch {
      return false
    }
  }

  /** @returns redacted credential facts for the browser. */
  async function credentialState(): Promise<CredentialView> {
    let info: CredentialRecordInfo | undefined
    try {
      info = await ctx.credentials.describeRecord(KEY)
    } catch {
      info = undefined
    }
    let expiresAt: number | null = null
    if (info?.configured !== true) usageCache = null
    if (info?.configured === true) {
      try {
        expiresAt = expiryOf(await ctx.credentials.readRecord(KEY))
      } catch {
        // Presence is still reportable; only the expiry hint is lost.
      }
    }
    return {
      configured: info?.configured === true,
      kind: typeof info?.kind === 'string' ? info.kind : null,
      writable: info?.writable === true,
      expiresAt,
    }
  }

  /**
   * Read ChatGPT subscription usage for the signed-in Codex account. Successful
   * snapshots are cached for a minute; failures are not, so Retry works at once.
   */
  async function usageSnapshot(): Promise<UsageView> {
    const cached = usageCache
    if (cached !== null && Date.now() - cached.at < USAGE_CACHE_MS) return cached.value
    const value = await readCodexUsage({ credentials: ctx.credentials, key: KEY })
    if (value.status === 'ready') usageCache = { at: value.fetchedAt, value }
    return value
  }

  /**
   * Snapshot the whole surface. Written from whitelisted fields: no access
   * token, refresh token, or raw credential record ever leaves the host.
   */
  async function snapshot(): Promise<LoginState> {
    const serverTime = Date.now()
    const serverSeq = ++snapshotSequence
    const flow = flowOf()
    const credential = await credentialState()
    const currentAttempt: AttemptView | null = attempt === null ? null : {
      id: attempt.id,
      status: attempt.status,
      startedAt: attempt.startedAt,
      message: attempt.message,
      authUrl: attempt.authUrl,
      code: attempt.code,
      error: attempt.error,
      prompt: attempt.prompt,
    }
    return {
      provider: PROVIDER,
      providerReady: providerReady(),
      flow,
      credential,
      attempt: currentAttempt,
      serverTime,
      serverSeq,
    }
  }

  /**
   * Wait for one answer from the browser. The promise settles exactly once;
   * the flow's own prompt.signal withdraws a prompt the flow no longer needs.
   * @param current - the attempt this prompt belongs to.
   * @param prompt - AuthorizationPrompt from the flow.
   * @returns the typed answer or a chosen option id.
   */
  function askPrompt(current: LoginAttempt, prompt: AuthorizationPrompt): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      if (attempt !== current || current.status !== 'running') {
        reject(new Error('The sign-in attempt is no longer running.'))
        return
      }
      // A well-behaved flow awaits one prompt at a time. Refuse a second one
      // rather than silently dropping the question someone is looking at.
      if (pending !== null) {
        reject(new Error('Another prompt is still waiting for an answer.'))
        return
      }
      const id = `p${++promptSequence}`
      const signal = prompt.signal
      let settled = false
      let entry: PendingPrompt | undefined
      let onAbort: (() => void) | undefined
      const finish = (settle: () => void): void => {
        if (settled) return
        settled = true
        if (signal !== undefined && onAbort !== undefined) signal.removeEventListener('abort', onAbort)
        if (pending === entry) pending = null
        if (current.prompt !== null && current.prompt.id === id) current.prompt = null
        settle()
      }
      onAbort = () => finish(() => reject(new Error('The prompt was withdrawn.')))
      entry = {
        id,
        current,
        answer(value) {
          finish(() => resolve(value))
        },
        fail(error) {
          finish(() => reject(error))
        },
      }
      if (signal?.aborted === true) {
        finish(() => reject(new Error('The prompt was withdrawn.')))
        return
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      current.prompt = publicPrompt(prompt, id)
      pending = entry
    })
  }

  /**
   * Begin one authorization attempt and return before it settles. Progress is
   * observed by polling the snapshot.
   * @param body - optional `{ method }`.
   */
  async function startLogin(body: Record<string, unknown>): Promise<LoginState> {
    if (attempt !== null && attempt.status === 'running') return snapshot()
    const flow = flowOf()
    if (!flow.available || flow.methods.length === 0) {
      throw new HttpError(
        409,
        'flow-unavailable',
        'No OpenAI Codex sign-in flow is registered. Enable the pi-ai model adapter first.',
      )
    }
    const requested = typeof body.method === 'string' && body.method.length > 0
      ? body.method
      : flow.methods[0]?.id ?? ''
    if (!flow.methods.some(method => method.id === requested)) {
      throw new HttpError(400, 'unknown-method', 'The requested sign-in method is not offered by the flow.')
    }
    if (flow.inFlight) {
      throw new HttpError(409, 'already-in-flight', 'An authorization attempt is already running for this account.')
    }

    const current: LoginAttempt = {
      id: `a${Date.now().toString(36)}${++attemptSequence}`,
      status: 'running',
      startedAt: Date.now(),
      message: null,
      authUrl: null,
      code: null,
      error: null,
      prompt: null,
      timer: undefined,
    }
    attempt = current
    const abort = new AbortController()
    let timedOut = false

    current.timer = setTimeout(() => {
      if (attempt !== current || current.status !== 'running') return
      timedOut = true
      try {
        ctx.authorization.cancel(KEY)
      } catch {
        // A missing flow cannot happen while begin() holds the key; the deadline
        // still withdraws the UI prompt below.
      }
      if (pending !== null && pending.current === current) {
        pending.fail(new Error('The sign-in attempt timed out.'))
      }
    }, LOGIN_TIMEOUT_MS)
    if (typeof current.timer?.unref === 'function') current.timer.unref()
    activeTimer = current.timer

    const interaction: AuthorizationInteraction = {
      notify(raw) {
        if (attempt !== current) return
        const notice = publicNotice(raw)
        current.message = notice.message.length > 0 ? notice.message : null
        if (notice.url !== undefined) current.authUrl = notice.url
        if (notice.code !== undefined) current.code = notice.code
      },
      prompt(prompt) {
        return askPrompt(current, prompt)
      },
    }

    void (async () => {
      try {
        const outcome = await ctx.authorization.begin({
          key: KEY,
          method: requested,
          interaction,
          signal: abort.signal,
        })
        if (attempt !== current) return
        if (outcome.status === 'authorized') {
          current.status = 'authorized'
          usageCache = null
        } else if (timedOut) {
          current.status = 'failed'
          current.error = 'TIMED_OUT'
        } else {
          current.status = 'cancelled'
        }
      } catch (error) {
        if (attempt === current) {
          current.status = 'failed'
          current.error = errorCodeOf(error)
        }
        ctx.logger?.warn?.('chatgpt-login: authorization failed (%s)', errorCodeOf(error))
      } finally {
        if (current.timer !== undefined) {
          clearTimeout(current.timer)
          if (activeTimer === current.timer) activeTimer = undefined
        }
        if (pending !== null && pending.current === current) {
          pending.fail(new Error('The sign-in attempt ended.'))
        }
        current.prompt = null
      }
    })()

    return snapshot()
  }

  /**
   * Deliver the browser's answer to the one waiting prompt.
   * @param body - `{ promptId, value }`.
   */
  async function answerPrompt(body: Record<string, unknown>): Promise<LoginState> {
    if (typeof body.promptId !== 'string' || typeof body.value !== 'string') {
      throw new HttpError(400, 'invalid-answer', 'promptId and value must be strings.')
    }
    if (body.value.length === 0) {
      throw new HttpError(400, 'empty-answer', 'Enter the requested value.')
    }
    if (body.value.length > MAX_VALUE_LENGTH) {
      throw new HttpError(413, 'answer-too-large', 'The answer is too large.')
    }
    if (pending === null || pending.id !== body.promptId) {
      throw new HttpError(409, 'stale-prompt', 'This prompt is no longer waiting for an answer.')
    }
    const waiting = pending
    pending = null
    waiting.answer(body.value)
    return snapshot()
  }

  /**
   * Withdraw the running attempt (the flow's own AbortSignal does the work).
   */
  async function cancelLogin(): Promise<LoginState> {
    const inFlight = flowOf().inFlight || (attempt !== null && attempt.status === 'running')
    if (inFlight) {
      try {
        ctx.authorization.cancel(KEY)
      } catch {
        // The attempt may have settled between the poll and this request.
      }
      if (pending !== null && pending.current === attempt) {
        pending.fail(new Error('The sign-in was cancelled.'))
      }
    }
    return snapshot()
  }

  /**
   * Remove DSH's stored credential. The provider configuration, the browser's
   * ChatGPT session, and any OpenAI-side grant are deliberately left alone.
   */
  async function logout(): Promise<LoginState> {
    const inFlight = flowOf().inFlight || (attempt !== null && attempt.status === 'running')
    if (inFlight) {
      try {
        ctx.authorization.cancel(KEY)
      } catch {
        // As in cancelLogin.
      }
      if (pending !== null && pending.current === attempt) {
        pending.fail(new Error('The sign-in was cancelled.'))
      }
    }
    attempt = null
    if (activeTimer !== undefined) {
      clearTimeout(activeTimer)
      activeTimer = undefined
    }
    usageCache = null
    await ctx.credentials.deleteRecord(KEY)
    return snapshot()
  }

  const routes: readonly RouteSpec[] = [
    { method: 'GET', suffix: '/state', run: () => snapshot() },
    { method: 'POST', suffix: '/start', run: body => startLogin(body) },
    { method: 'POST', suffix: '/answer', run: body => answerPrompt(body) },
    { method: 'POST', suffix: '/cancel', run: () => cancelLogin() },
    { method: 'POST', suffix: '/logout', run: () => logout() },
  ]

  /**
   * Register one owner-only JSON route with shared admission, method, body and
   * error handling. `key` names the success field the browser reads.
   */
  function registerRoute(
    method: RouteMethod,
    suffix: string,
    key: 'state' | 'usage',
    run: (body: Record<string, unknown>) => Promise<unknown>,
  ): void {
    ctx.effect(() => ctx.webServer.register({
      kind: 'exact',
      auth: 'required',
      path: `${ROUTE_PREFIX}${suffix}`,
      handler: async (req, res, peer) => {
        if (peer?.principal.kind !== 'owner') {
          sendJson(res, 403, { ok: false, error: { code: 'forbidden', message: 'Owner access is required.' } })
          return
        }
        if (req.method !== method) {
          res.statusCode = 405
          res.setHeader('allow', method)
          res.end()
          return
        }
        try {
          const body = method === 'POST' ? await readJsonBody(req) : {}
          const result = await run(body)
          sendJson(res, 200, { ok: true, [key]: result })
        } catch (error) {
          if (error instanceof HttpError) {
            sendJson(res, error.status, { ok: false, error: { code: error.code, message: error.message } })
            return
          }
          ctx.logger?.warn?.('chatgpt-login: %s %s request failed (%s)', method, suffix, errorCodeOf(error))
          sendJson(res, 500, { ok: false, error: { code: 'internal', message: 'The request failed.' } })
        }
      },
    }), `chatgpt-login: ${method} ${ROUTE_PREFIX}${suffix}`)
  }

  for (const route of routes) registerRoute(route.method, route.suffix, 'state', route.run)
  registerRoute('GET', '/usage', 'usage', () => usageSnapshot())

  ctx.effect(() => () => {
    if (attempt !== null && attempt.status === 'running') {
      try {
        ctx.authorization.cancel(KEY)
      } catch {
        // Disposal must continue even when the authorization seam is gone.
      }
      if (pending !== null) pending.fail(new Error('The login plugin was unloaded.'))
    }
    if (activeTimer !== undefined) clearTimeout(activeTimer)
    activeTimer = undefined
    attempt = null
    pending = null
  }, 'chatgpt-login: withdraw a running attempt on dispose')
}
