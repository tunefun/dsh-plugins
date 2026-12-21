/**
 * Client half of the ChatGPT Plus login plugin.
 *
 * It adds a small account panel to the OpenAI Codex provider card in
 * Settings → Models. Buttons call the plugin's owner-only JSON routes on the
 * same WebServer; the host then drives the existing `ctx.authorization` flow.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { PropsLocale, PropsRuntime, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: load the Context augmentations for `ctx.locale`, `ctx.slots` and the
// Settings → Models slot contract this plugin occupies.
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings-models/client'
import { EN, ZH } from './locales.ts'
import {
  PROVIDER,
  ROUTE_PREFIX,
  isRecord,
  type ApiFailure,
  type ApiResponse,
  type AttemptView,
  type ChatGptLoginRoute,
  type LoginState,
  type PromptOptionView,
  type PromptView,
} from '../shared.ts'

/** Cordis services this browser plugin needs. */
export const inject = ['slots', 'locale']

const NAME = '@tunefun/dsh-chatgpt-login'
const NS = 'chatgpt-login' as const
const SLOT = 'settings.models.provider-card' as const
/** The pi-ai adapter's settings namespace keys its provider-card slot. */
const SLOT_KEY = 'llm-pi-ai'
const POLL_MS = 1200

/** Props the slot framework composes for this keyed provider-card occupant. */
type PanelProps = PropsRuntime<typeof SLOT> & PropsLocale<typeof NS>
/** Translate function bound to this plugin's declared locale namespace. */
type Translate = TranslateNS<typeof NS>
type PromptSubmission = (promptId: string, value: string) => void

/**
 * A failed request from the plugin's own API.
 * @param code - stable error code, when the host sent one.
 * @param message - fallback diagnostic.
 */
class RequestError extends Error {
  readonly code: string | undefined

  constructor(code: string | undefined, message: string) {
    super(message)
    this.name = 'RequestError'
    this.code = code
  }
}

/**
 * Call one host route. The server's success wrapper is `{ ok: true, state }`.
 * @param path - endpoint suffix.
 * @param payload - JSON body for POST endpoints.
 * @returns current wire state.
 */
async function request(path: ChatGptLoginRoute, payload?: Record<string, unknown>): Promise<LoginState> {
  let response: Response
  try {
    response = await fetch(`${ROUTE_PREFIX.slice(1)}/${path}`, payload === undefined
      ? { method: 'GET', headers: { accept: 'application/json' }, cache: 'no-store' }
      : {
          method: 'POST',
          headers: { accept: 'application/json', 'content-type': 'application/json' },
          body: JSON.stringify(payload),
          cache: 'no-store',
        })
  } catch (error) {
    throw new RequestError('network', error instanceof Error ? error.message : String(error))
  }
  let data: unknown
  try {
    data = await response.json()
  } catch {
    throw new RequestError('http', `HTTP ${response.status}`)
  }
  if (!response.ok || !isApiResponse(data) || data.ok !== true) {
    throw failureOf(data, response.status)
  }
  return data.state
}

/**
 * @param value - parsed JSON body.
 * @returns whether it has the envelope shape this planner understands.
 */
function isApiResponse(value: unknown): value is ApiResponse {
  return isRecord(value) && typeof value.ok === 'boolean'
}

/**
 * Read the server's failure envelope without assuming its shape.
 * @param data - parsed JSON body.
 * @param status - HTTP status.
 */
function failureOf(data: unknown, status: number): RequestError {
  if (isRecord(data) && isRecord(data.error) && typeof data.error.code === 'string') {
    const error = data.error as ApiFailure['error']
    return new RequestError(error.code, typeof error.message === 'string' ? error.message : `HTTP ${status}`)
  }
  return new RequestError('http', `HTTP ${status}`)
}

interface LoginStateHandle {
  readonly state: LoginState | null
  readonly accept: (next: LoginState) => void
  readonly loadError: Error | null
  readonly retry: () => void
}

/**
 * Poll the host state while the panel is mounted. The interval starts after
 * the previous answer settles, so a slow request never stacks.
 */
function useLoginState(): LoginStateHandle {
  const [state, setState] = useState<LoginState | null>(null)
  const [loadError, setLoadError] = useState<Error | null>(null)
  const [epoch, setEpoch] = useState(0)
  const newest = useRef({ time: -Infinity, seq: 0 })
  // A slow GET must not replace a newer state delivered by a POST response:
  // an old snapshot would bring back a prompt that was already answered.
  const accept = useCallback((next: LoginState): void => {
    const time = next.serverTime
    const seq = next.serverSeq
    if (time < newest.current.time || (time === newest.current.time && seq < newest.current.seq)) return
    newest.current = { time, seq }
    setState(next)
  }, [])
  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = async (): Promise<void> => {
      try {
        const next = await request('state')
        if (!stopped) {
          accept(next)
          setLoadError(null)
        }
      } catch (error) {
        if (!stopped) setLoadError(error instanceof Error ? error : new Error(String(error)))
      }
      if (!stopped) timer = setTimeout(() => { void tick() }, POLL_MS)
    }
    void tick()
    return () => {
      stopped = true
      if (timer !== undefined) clearTimeout(timer)
    }
  }, [epoch, accept])
  return { state, accept, loadError, retry: () => setEpoch(value => value + 1) }
}

/**
 * @param value - epoch milliseconds.
 * @returns a short localized date and time.
 */
function formatDate(value: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
  } catch {
    return new Date(value).toLocaleString()
  }
}

/**
 * Translate an API failure for the account panel.
 * @param error - RequestError or an arbitrary failure.
 * @param t - locale translator.
 * @returns display copy.
 */
function errorCopy(error: unknown, t: Translate): string {
  const code = error instanceof RequestError ? error.code : undefined
  if (code === 'flow-unavailable') return t('flowMissing')
  if (code === 'already-in-flight') return t('alreadyInFlight')
  if (code === 'copy-failed') return t('copyFailed')
  return t('actionFailed')
}

/**
 * Turn the host's non-secret failure code into localized copy.
 * @param code - stable code returned by the host, never an error message.
 * @param t - locale translator.
 * @returns display copy.
 */
function attemptFailureCopy(code: string | null, t: Translate): string {
  if (code === 'TIMED_OUT') return t('signInTimedOut')
  if (code === 'NO_FLOW') return t('flowMissing')
  if (code === 'ALREADY_IN_FLIGHT') return t('alreadyInFlight')
  return t('signInFailed')
}

/**
 * @param option - a flow-owned select choice.
 * @param t - locale translator.
 * @returns localized label for the two OpenAI Codex methods, else the flow's label.
 */
function optionLabel(option: PromptOptionView, t: Translate): string {
  if (option.id === 'browser') return t('methodBrowser')
  if (option.id === 'device_code') return t('methodDevice')
  return option.label || option.id
}

interface PromptBoxProps {
  readonly prompt: PromptView
  readonly busy: string | null
  readonly submit: PromptSubmission
  readonly t: Translate
}

/**
 * Render the one prompt the flow is waiting on. Keyed by prompt id at the
 * call site so a fresh prompt starts with an empty draft.
 */
function PromptBox({ prompt, busy, submit, t }: PromptBoxProps) {
  const [value, setValue] = useState('')
  if (prompt.kind === 'select') {
    return (
      <div className="tfl-prompt" role="group" aria-label={t('chooseMethod')}>
        <span className="tfl-prompt-title">{t('chooseMethod')}</span>
        <div className="tfl-actions">
          {(prompt.options ?? []).map((option, index) => (
            <button
              key={option.id}
              type="button"
              className={`tfl-button${index === 0 ? ' tfl-primary' : ''}`}
              disabled={busy !== null}
              autoFocus={index === 0}
              onClick={() => { submit(prompt.id, option.id) }}
            >{optionLabel(option, t)}</button>
          ))}
        </div>
      </div>
    )
  }
  const trimmed = value.trim()
  const inputId = `${NAME}-prompt-${prompt.id}`
  return (
    <form
      className="tfl-prompt"
      onSubmit={(event) => {
        event.preventDefault()
        if (trimmed.length > 0 && busy === null) submit(prompt.id, trimmed)
      }}
    >
      <label className="tfl-prompt-title" htmlFor={inputId}>{t('pastePrompt')}</label>
      {prompt.message && prompt.message !== 'Complete login in your browser, or paste the authorization code / redirect URL here:'
        ? <span className="tfl-note">{prompt.message}</span>
        : null}
      <div className="tfl-form-row">
        <input
          id={inputId}
          className="tfl-input"
          type={prompt.kind === 'secret' ? 'password' : 'text'}
          value={value}
          onChange={event => setValue(event.target.value)}
          placeholder={t('promptPlaceholder')}
          autoComplete="off"
          spellCheck={false}
          disabled={busy !== null}
          autoFocus
        />
        <button
          type="submit"
          className="tfl-button tfl-primary"
          disabled={busy !== null || trimmed.length === 0}
        >{t('submit')}</button>
      </div>
    </form>
  )
}

/**
 * The account panel inside one OpenAI Codex provider card.
 * @param t - translator composed by the slot runtime.
 */
function ChatGptLoginPanel({ t }: { readonly t: Translate }) {
  const { state, accept, loadError, retry } = useLoginState()
  const [busy, setBusy] = useState<string | null>(null)
  const [actionError, setActionError] = useState<Error | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [copied, setCopied] = useState(false)
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => () => {
    if (copyTimer.current !== undefined) clearTimeout(copyTimer.current)
  }, [])

  /**
   * Run one state-changing request with shared busy and failure handling.
   * @param name - local operation name used only for disabling controls.
   * @param operation - request returning the next snapshot.
   */
  const run = async (name: string, operation: () => Promise<LoginState>): Promise<void> => {
    if (busy !== null) return
    setBusy(name)
    setActionError(null)
    try {
      accept(await operation())
    } catch (error) {
      setActionError(error instanceof Error ? error : new Error(String(error)))
    } finally {
      setBusy(null)
    }
  }

  if (state === null) {
    return (
      <div className="tfl-panel">
        <div className="tfl-title-row"><span className="tfl-title">{t('title')}</span></div>
        {loadError === null
          ? <p className="tfl-note" role="status">{t('checking')}</p>
          : (
            <>
              <p className="tfl-error" role="alert">{t('stateError')}</p>
              <div className="tfl-actions">
                <button type="button" className="tfl-button" onClick={retry}>{t('retry')}</button>
              </div>
            </>
          )}
      </div>
    )
  }

  const attempt: AttemptView | null = state.attempt
  const attemptRunning = attempt !== null && attempt.status === 'running'
  const foreignInFlight = !attemptRunning && state.flow.inFlight
  const spinning = attemptRunning || foreignInFlight
  const signedIn = state.credential.configured
  const flowAvailable = state.flow.available
  const statusText = spinning
    ? t('statusSigningIn')
    : signedIn ? t('statusSignedIn') : t('statusSignedOut')
  const expiry = signedIn && state.credential.expiresAt !== null
    ? formatDate(state.credential.expiresAt)
    : null

  const signIn = (): void => { void run('start', () => request('start', {})) }
  const cancelSignIn = (): void => { void run('cancel', () => request('cancel', {})) }
  const submitPrompt: PromptSubmission = (promptId, value) => {
    void run('answer', () => request('answer', { promptId, value }))
  }
  const signOut = (): void => {
    void run('logout', async () => {
      const next = await request('logout', {})
      setConfirming(false)
      return next
    })
  }
  const copyLink = async (url: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      if (copyTimer.current !== undefined) clearTimeout(copyTimer.current)
      copyTimer.current = setTimeout(() => setCopied(false), 2000)
    } catch {
      setActionError(new RequestError('copy-failed', 'Clipboard unavailable'))
    }
  }

  return (
    <div className="tfl-panel">
      <div className="tfl-header-row">
        <div className="tfl-title-row">
          <span className="tfl-title">{t('title')}</span>
          <span className="tfl-status" role="status">
            <span
              className={`tfl-dot${signedIn ? ' tfl-dot-on' : ''}${spinning ? ' tfl-dot-busy' : ''}`}
              aria-hidden="true"
            />
            {statusText}
          </span>
        </div>
        {!spinning && signedIn && !confirming
          ? (
            <button
              type="button"
              className="tfl-button"
              disabled={busy !== null}
              onClick={() => { setConfirming(true); setActionError(null) }}
            >{t('signOut')}</button>
          )
          : null}
      </div>

      {signedIn
        ? <p className="tfl-description">{expiry === null ? t('signedInHint') : t('expires').replace('{date}', expiry)}</p>
        : <p className="tfl-description">{t('description')}</p>}

      {state.providerReady === false
        ? <p className="tfl-warn" role="status">{t('providerMissing')}</p>
        : null}

      {loadError !== null
        ? (
          <p className="tfl-error" role="alert">
            {t('stateError')}{' '}
            <button type="button" className="tfl-link-button" onClick={retry}>{t('retry')}</button>
          </p>
        )
        : null}

      {actionError !== null
        ? <p className="tfl-error" role="alert">{errorCopy(actionError, t)}</p>
        : null}

      {confirming
        ? (
          <div className="tfl-confirm" role="group" aria-label={t('signOutQuestion')}>
            <span className="tfl-confirm-title">{t('signOutQuestion')}</span>
            <p className="tfl-description">{t('signOutNote')}</p>
            <div className="tfl-actions">
              <button
                type="button"
                className="tfl-button"
                disabled={busy !== null}
                onClick={() => setConfirming(false)}
                autoFocus
              >{t('signOutKeep')}</button>
              <button
                type="button"
                className="tfl-button tfl-danger"
                disabled={busy !== null}
                onClick={signOut}
              >{busy === 'logout' ? t('working') : t('signOutConfirm')}</button>
            </div>
          </div>
        )
        : null}

      {attemptRunning
        ? (
          <div className="tfl-stack">
            {attempt.authUrl
              ? (
                <div className="tfl-auth-box">
                  <div className="tfl-actions">
                    <a
                      className="tfl-button tfl-primary"
                      href={attempt.authUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >{t('openAuthPage')}</a>
                    <button
                      type="button"
                      className="tfl-button"
                      onClick={() => { void copyLink(attempt.authUrl as string) }}
                    >{copied ? t('copied') : t('copyLink')}</button>
                  </div>
                  {attempt.code
                    ? (
                      <div className="tfl-code-row">
                        <span>{t('waitDevice')}</span>
                        <code className="tfl-code">{attempt.code}</code>
                      </div>
                    )
                    : <p className="tfl-note">{t('waitBrowser')}</p>}
                  <p className="tfl-note">{t('fallbackHint')}</p>
                </div>
              )
              : null}
            {attempt.prompt !== null
              ? <PromptBox key={attempt.prompt.id} prompt={attempt.prompt} busy={busy} submit={submitPrompt} t={t} />
              : null}
            {!attempt.authUrl && attempt.prompt === null
              ? <p className="tfl-note" role="status">{attempt.message || t('statusSigningIn')}</p>
              : null}
            <div className="tfl-actions">
              <button
                type="button"
                className="tfl-button"
                disabled={busy !== null}
                onClick={cancelSignIn}
              >{t('cancelSignIn')}</button>
            </div>
          </div>
        )
        : null}

      {foreignInFlight
        ? (
          <div className="tfl-stack">
            <p className="tfl-note" role="status">{t('alreadyInFlight')}</p>
            <div className="tfl-actions">
              <button type="button" className="tfl-button" disabled={busy !== null} onClick={cancelSignIn}>
                {t('cancelSignIn')}
              </button>
            </div>
          </div>
        )
        : null}

      {!spinning && attempt !== null && attempt.status === 'authorized'
        ? <p className="tfl-success" role="status">{t('signInDone')}</p>
        : null}
      {!spinning && attempt !== null && attempt.status === 'cancelled'
        ? <p className="tfl-note" role="status">{t('signInCancelled')}</p>
        : null}
      {!spinning && attempt !== null && attempt.status === 'failed'
        ? <p className="tfl-error" role="alert">{attemptFailureCopy(attempt.error, t)}</p>
        : null}

      {!flowAvailable
        ? <p className="tfl-error" role="alert">{t('flowMissing')}</p>
        : null}

      {!spinning && !signedIn && flowAvailable
        ? (
          <div className="tfl-actions">
            <button
              type="button"
              className="tfl-button tfl-primary"
              disabled={busy !== null}
              onClick={signIn}
            >{busy === 'start' ? t('working') : t('signIn')}</button>
          </div>
        )
        : null}
    </div>
  )
}

/**
 * Provider-card slot occupant. Other pi-ai providers share this keyed slot,
 * so the panel appears only on the OpenAI Codex route's card.
 */
export function ProviderCardExtras(props: PanelProps) {
  if (props.provider.provider !== PROVIDER) return null
  return <ChatGptLoginPanel t={props.t} />
}

/**
 * Register the locale dictionaries and the provider-card slot occupant.
 * @param ctx - client plugin context.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => {
    const disposeEn = ctx.locale.register(NS, 'en', EN)
    const disposeZh = ctx.locale.register(NS, 'zh', ZH)
    return () => {
      disposeEn()
      disposeZh()
    }
  }, 'chatgpt-login: locale')
  ctx.slots.inject(SLOT, () => ctx.slots.register({
    name: SLOT,
    key: SLOT_KEY,
    locale: NS,
  }, ProviderCardExtras))
}
