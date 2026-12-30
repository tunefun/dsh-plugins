/**
 * Client half of the ChatGPT Plus login plugin.
 *
 * It adds a small account panel to the OpenAI Codex provider card in
 * Settings → Models. Buttons call the plugin's owner-only JSON routes on the
 * same WebServer; the host then drives the existing `ctx.authorization` flow.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { PropsLocale, PropsRuntime, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: load the Context augmentations for `ctx.locale`, `ctx.slots` and the
// Settings → Models slot contract this plugin occupies.
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings-models/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import { EN, ZH } from './locales.ts'
import {
  PROVIDER,
  ROUTE_PREFIX,
  isRecord,
  type ApiFailure,
  type AttemptView,
  type ChatGptLoginRoute,
  type LoginState,
  type PromptOptionView,
  type PromptView,
  type UsageView,
  type UsageWindowView,
} from '../shared.ts'

/** Cordis services this browser plugin needs. */
export const inject = ['slots', 'locale']

const NAME = '@tunefun/dsh-chatgpt-login'
const NS = 'chatgpt-login' as const
const SLOT = 'settings.models.provider-card' as const
const SIDEBAR_USAGE_SLOT = 'sidebar.footer.action' as const
/** The pi-ai adapter's settings namespace keys its provider-card slot. */
const SLOT_KEY = 'llm-pi-ai'
const POLL_MS = 1200
const USAGE_POLL_MS = 60_000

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
 * Call one host route and require its `{ ok: true }` success envelope.
 * @param path - endpoint suffix.
 * @param payload - JSON body for POST endpoints.
 */
async function callApi(path: ChatGptLoginRoute, payload?: Record<string, unknown>): Promise<Record<string, unknown>> {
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
  if (!response.ok || !isRecord(data) || data.ok !== true) {
    throw failureOf(data, response.status)
  }
  return data
}

/**
 * Call one state endpoint and return its snapshot.
 * @param path - endpoint suffix.
 * @param payload - JSON body for POST endpoints.
 */
async function request(path: ChatGptLoginRoute, payload?: Record<string, unknown>): Promise<LoginState> {
  const data = await callApi(path, payload)
  if (!isRecord(data.state)) throw new RequestError('http', 'The state response is missing.')
  return data.state as unknown as LoginState
}

/**
 * Read the ChatGPT subscription usage snapshot.
 */
async function requestUsage(): Promise<UsageView> {
  const data = await callApi('usage')
  const usage = data.usage
  if (!isRecord(usage) || typeof usage.status !== 'string' || !Array.isArray(usage.windows)) {
    throw new RequestError('http', 'The usage response is missing.')
  }
  return usage as unknown as UsageView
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

interface CodexUsageHandle {
  readonly usage: UsageView | null
  readonly error: Error | null
  readonly retry: () => void
}

/**
 * Load ChatGPT subscription usage while the panel has a signed-in credential
 * and refresh it once a minute. A failed request leaves the last snapshot in
 * place and exposes Retry.
 */
function useCodexUsage(enabled: boolean): CodexUsageHandle {
  const [usage, setUsage] = useState<UsageView | null>(null)
  const [error, setError] = useState<Error | null>(null)
  const [epoch, setEpoch] = useState(0)
  useEffect(() => {
    if (!enabled) {
      setUsage(null)
      setError(null)
      return
    }
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = async (): Promise<void> => {
      try {
        const next = await requestUsage()
        if (!stopped) {
          setUsage(next)
          setError(null)
        }
      } catch (failure) {
        if (!stopped) setError(failure instanceof Error ? failure : new Error(String(failure)))
      }
      if (!stopped) timer = setTimeout(() => { void tick() }, USAGE_POLL_MS)
    }
    void tick()
    return () => {
      stopped = true
      if (timer !== undefined) clearTimeout(timer)
    }
  }, [enabled, epoch])
  return {
    usage,
    error,
    retry: () => {
      setError(null)
      setEpoch(value => value + 1)
    },
  }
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

/**
 * @param plan - backend plan name such as `plus` or `pro`.
 * @returns a capitalized product label; the backend value is never rendered verbatim.
 */
function usagePlanLabel(plan: string): string {
  const words = plan.trim().split(/[\s_-]+/).filter(Boolean)
  if (words.length === 0) return plan
  const label = words.map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ')
  return /^chatgpt\b/i.test(label) ? label : `ChatGPT ${label}`
}

/**
 * Name a limit by its duration, not by primary/secondary wire position: the
 * backend sometimes carries the weekly window in `primary_window`.
 */
function usageWindowLabel(window: UsageWindowView, t: Translate): string {
  if (window.windowSeconds === 18_000) return t('usageFiveHour')
  if (window.windowSeconds === 604_800) return t('usageWeekly')
  return t('usageWindow')
}

/**
 * @param code - stable host error code, never a raw backend message.
 * @param t - locale translator.
 * @returns display copy and whether re-sign-in is needed.
 */
function usageErrorCopy(code: string | null, t: Translate): string {
  if (code === 'usage-unauthorized' || code === 'usage-refresh-failed') return t('usageReauth')
  if (code === 'usage-rate-limited') return t('usageRateLimited')
  if (code === 'usage-unavailable' || code === 'usage-signed-out') return t('usageUnavailable')
  return t('usageError')
}

interface UsagePanelProps {
  readonly usage: UsageView | null
  readonly error: Error | null
  readonly retry: () => void
  readonly t: Translate
}

/**
 * @param window - one usage window, with the backend's used percentage.
 * @returns the clamped remaining percentage Codex shows in its usage UI.
 */
function usagePercentRemaining(window: UsageWindowView): number {
  return Math.max(0, Math.min(100, 100 - window.usedPercent))
}

/**
 * Render ChatGPT subscription usage: plan, one row per returned limit window,
 * and its reset time. The host returns only percentages and durations.
 */
function UsagePanel({ usage, error, retry, t }: UsagePanelProps) {
  const retryButton = (
    <button type="button" className="tfl-link-button" onClick={retry}>{t('retry')}</button>
  )
  let body: ReactNode
  if (error !== null) {
    body = <p className="tfl-usage-message" role="status">{t('usageError')} {retryButton}</p>
  } else if (usage === null) {
    body = <p className="tfl-usage-message" role="status">{t('usageLoading')}</p>
  } else if (usage.status === 'signed-out') {
    return null
  } else if (usage.status !== 'ready') {
    const code = usage.errorCode ?? (usage.status === 'unavailable' ? 'usage-unavailable' : null)
    body = (
      <p className="tfl-usage-message" role="status">
        {usageErrorCopy(code, t)}
        {usage.status === 'error' ? <> {retryButton}</> : null}
      </p>
    )
  } else {
    body = (
      <>
        {usage.limitReached
          ? <p className="tfl-warn" role="status">{t('usageLimitReached')}</p>
          : null}
        {usage.windows.length === 0
          ? <p className="tfl-usage-message">{t('usageNoData')}</p>
          : usage.windows.map((window, index) => {
              const percent = Math.round(usagePercentRemaining(window))
              const label = usageWindowLabel(window, t)
              return (
                <div className="tfl-usage-row" key={`${window.windowSeconds}-${index}`}>
                  <div className="tfl-usage-row-head">
                    <span className="tfl-usage-window">{label}</span>
                    <span className="tfl-usage-value">{t('usageRemaining').replace('{percent}', String(percent))}</span>
                  </div>
                  <div
                    className="tfl-meter"
                    role="progressbar"
                    aria-label={label}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={percent}
                  >
                    <span className="tfl-meter-fill" style={{ width: `${percent}%` }} />
                  </div>
                  {window.resetsAt !== null
                    ? (
                      <span className="tfl-usage-reset">
                        {t('usageResets').replace('{date}', formatDate(window.resetsAt))}
                      </span>
                    )
                    : null}
                </div>
              )
            })}
      </>
    )
  }

  return (
    <div className="tfl-usage" role="group" aria-label={t('usageTitle')}>
      <div className="tfl-usage-head">
        <span className="tfl-usage-title">{t('usageTitle')}</span>
        {error === null && usage !== null && usage.status === 'ready'
          && usage.plan !== null && usage.plan.length > 0
          ? <span className="tfl-usage-plan">{usagePlanLabel(usage.plan)}</span>
          : null}
      </div>
      {body}
    </div>
  )
}

/**
 * Build the compact sidebar summary. Window names come from the duration:
 * "5h" and "Wk"/"周" rather than the backend's primary/secondary position.
 */
function usageShortSummary(windows: readonly UsageWindowView[], t: Translate): string {
  return windows.slice(0, 2).map(window => {
    const label = window.windowSeconds === 18_000
      ? t('usageShortFiveHour')
      : window.windowSeconds === 604_800 ? t('usageShortWeekly') : t('usageShortWindow')
    const percent = Math.round(usagePercentRemaining(window))
    return `${label} ${t('usageRemaining').replace('{percent}', String(percent))}`
  }).join(' · ')
}

const USAGE_RING_TOP_PATH = 'M6.4244 7.9652A12.5 12.5 0 0 1 25.5756 7.9652'
const USAGE_RING_BOTTOM_PATH = 'M3.6899 13.8294A12.5 12.5 0 1 0 28.3101 13.8294'
const USAGE_RING_FULL_PATH = 'M16 3.5A12.5 12.5 0 1 1 16 28.5A12.5 12.5 0 1 1 16 3.5'

/**
 * Convert used-percent windows into the remaining values Codex draws. The
 * 5-hour window owns the short top arc, the weekly window the long bottom
 * arc; with only one recognized window Codex draws one full ring.
 */
function usageRingRemaining(windows: readonly UsageWindowView[]): { readonly primary: number; readonly secondary: number | undefined } {
  const fiveHour = windows.find(window => Math.abs(window.windowSeconds - 18_000) <= 60)
  const weekly = windows.find(window => Math.abs(window.windowSeconds - 604_800) <= 60)
  if (fiveHour !== undefined) {
    return {
      primary: usagePercentRemaining(fiveHour),
      secondary: weekly === undefined ? undefined : usagePercentRemaining(weekly),
    }
  }
  if (weekly !== undefined) return { primary: usagePercentRemaining(weekly), secondary: undefined }
  const fallback = windows[0]
  return { primary: fallback === undefined ? 0 : usagePercentRemaining(fallback), secondary: undefined }
}

/**
 * Codex-style quota glyph: the 5-hour window's remaining share fills the top
 * arc and the weekly remaining share fills the longer bottom arc. Both paths
 * are normalized to pathLength 100, so the dash offset is exactly 100 minus
 * the remaining percentage (the same calculation Codex uses). A single
 * window becomes a full ring. The central diamond is the shared symbol.
 */
function UsageRing({ windows, warning }: { readonly windows: readonly UsageWindowView[]; readonly warning: boolean }) {
  const { primary, secondary } = usageRingRemaining(windows)
  const segments = secondary === undefined
    ? [{ key: 'primary', path: USAGE_RING_FULL_PATH, remaining: primary }]
    : [
        { key: 'primary', path: USAGE_RING_TOP_PATH, remaining: primary },
        { key: 'secondary', path: USAGE_RING_BOTTOM_PATH, remaining: secondary },
      ]
  return (
    <svg
      className={`tfl-foot-ring${warning ? ' tfl-foot-ring-warn' : ''}`}
      width="24"
      height="24"
      viewBox="2.5 2.5 27 27"
      fill="none"
      strokeWidth="2"
      aria-hidden="true"
    >
      {segments.map(segment => (
        <g key={segment.key}>
          <path className="tfl-foot-ring-track" d={segment.path} stroke="currentColor" strokeLinecap="round" />
          <path
            className={`tfl-foot-ring-arc${segment.remaining < 15 ? ' tfl-foot-ring-low' : ''}`}
            d={segment.path}
            stroke="currentColor"
            strokeLinecap="round"
            pathLength={100}
            strokeDasharray={100}
            strokeDashoffset={100 - segment.remaining}
            opacity={segment.remaining > 0 ? 1 : 0}
          />
        </g>
      ))}
      <path d="M16 11.1 20.9 16 16 20.9 11.1 16Z" fill="currentColor" fillOpacity="0.32" />
    </svg>
  )
}

/** Props the sidebar footer composes for its usage action. */
type SidebarUsageProps = PropsRuntime<typeof SIDEBAR_USAGE_SLOT> & PropsLocale<typeof NS>

const USAGE_BUTTON_HEIGHT = 32
const USAGE_PANEL_WIDTH = 320

interface UsageFooterAnchor {
  readonly right: number
  readonly top: number
}

interface UsagePanelAnchor {
  readonly left: number
  readonly bottom: number
}

/**
 * Persistent ChatGPT quota entry beside the account row at the sidebar foot.
 * The action slot wrapper is zero-sized: the round button is fixed over the
 * right edge of the account trigger, so it never changes the footer height and the
 * workspace/session list keeps its full space. In the 36px rail there is no
 * account-row space beside it, so the entry hides until the sidebar is wide.
 * Clicking opens the same detailed usage view in a fixed card centered above
 * the button, matching Codex's quota control.
 */
export function SidebarUsage({ wide, t, useDocumentViewport }: SidebarUsageProps) {
  const { usage, error, retry } = useCodexUsage(true)
  const [open, setOpen] = useState(false)
  const [anchor, setAnchor] = useState<UsageFooterAnchor | undefined>(undefined)
  const [panelAnchor, setPanelAnchor] = useState<UsagePanelAnchor | undefined>(undefined)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const viewport = useDocumentViewport()
  const visible = wide && usage !== null && usage.status !== 'signed-out'

  useEffect(() => {
    if (!visible) setOpen(false)
  }, [visible])

  /*
   * Slot anchors are display:contents, so our root's parent is the footer
   * actions flex row and its next sibling is the shipped settings slot — the
   * account trigger row. Measure that trigger instead of guessing a fixed
   * offset: footer actions above it (for example plugin tools) vary in height.
   * The chip is fixed at the trigger's right edge, never in flow, so it does
   * not steal height from the workspace/session list.
   */
  useLayoutEffect(() => {
    if (!visible) {
      setAnchor(undefined)
      setPanelAnchor(undefined)
      return
    }
    const host = rootRef.current
    if (host === null) return
    // Slot anchors are real display:contents DOM nodes. Go through the outer
    // `data-slot` anchor to reach the sidebar's footer actions flex row.
    const slotAnchor = host.closest('[data-slot="sidebar.footer.action"]')
    const footerActions = slotAnchor?.parentElement ?? null
    const settingsArea = footerActions?.nextElementSibling ?? null
    let observedAccount: HTMLElement | null = null
    const observer = new ResizeObserver(measure)
    function findAccount(): HTMLElement | null {
      if (!(settingsArea instanceof HTMLElement)) return null
      const candidate = settingsArea.querySelector('button[aria-haspopup="menu"], button[aria-haspopup="dialog"]')
      return candidate instanceof HTMLElement && candidate.getClientRects().length > 0 ? candidate : null
    }
    function observeAccount(account: HTMLElement | null): void {
      if (account === observedAccount) return
      if (observedAccount !== null) observer.unobserve(observedAccount)
      observedAccount = account
      if (account !== null) observer.observe(account)
    }
    function measure(): void {
      const account = findAccount()
      observeAccount(account)
      if (account === null) {
        setAnchor(undefined)
        return
      }
      const accountRect = account.getBoundingClientRect()
      const next: UsageFooterAnchor = {
        right: Math.max(12, window.innerWidth - accountRect.right + 2),
        top: Math.round(accountRect.top + (accountRect.height - USAGE_BUTTON_HEIGHT) / 2),
      }
      setAnchor(previous => previous !== undefined
        && previous.right === next.right && previous.top === next.top
        ? previous : next)
      if (!open) {
        setPanelAnchor(undefined)
        return
      }
      const button = buttonRef.current
      if (button === null) return
      const buttonRect = button.getBoundingClientRect()
      // Codex centers its quota card over the ring. Keep the card inside the
      // viewport at narrow widths instead of pinning it to the sidebar edge.
      const panelWidth = Math.min(USAGE_PANEL_WIDTH, Math.max(0, viewport.width - 24))
      const center = buttonRect.left + buttonRect.width / 2
      const left = Math.max(8, Math.min(center - panelWidth / 2, viewport.width - panelWidth - 8))
      const nextPanel: UsagePanelAnchor = {
        left: Math.round(left),
        bottom: Math.max(8, viewport.height - buttonRect.top + 8),
      }
      setPanelAnchor(previous => previous !== undefined
        && previous.left === nextPanel.left && previous.bottom === nextPanel.bottom
        ? previous : nextPanel)
    }
    measure()
    if (footerActions !== null) observer.observe(footerActions)
    // The update/connection indicator appearing narrows the account trigger
    // without changing the settings area's own box. Observe the trigger itself
    // (and the slot's DOM, in case React replaces that trigger) so the quota
    // button moves to the indicator's left immediately instead of sitting on
    // the stale right edge until the next viewport resize or usage poll.
    const mutations = new MutationObserver(measure)
    if (settingsArea instanceof HTMLElement) {
      mutations.observe(settingsArea, { childList: true, subtree: true, characterData: true })
    }
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      mutations.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [visible, open, viewport])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent): void => {
      const root = rootRef.current
      if (root !== null && event.target instanceof Node && !root.contains(event.target)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  // Keep the zero-sized wrapper mounted while the anchor is still being
  // measured. Returning null here would leave rootRef.current null, so the
  // measuring effect could never observe the account row (and never show the
  // chip). The wrapper takes no layout space; the visible button waits for the
  // first successful measurement.
  if (!visible || usage === null) return null

  const ready = error === null && usage.status === 'ready'
  const peak = ready ? usage.windows.reduce((highest, window) => Math.max(highest, window.usedPercent), 0) : 0
  const warning = !ready || usage.limitReached || peak >= 100
  const summary = ready
    ? (usage.windows.length === 0 ? t('usageBadgeEmpty') : usageShortSummary(usage.windows, t))
    : t('usageBadgeError')
  const label = `${t('usageBadgeLabel')}: ${summary}`

  return (
    <div ref={rootRef} className="tfl-foot">
      {anchor !== undefined && (
        <>
          {open && panelAnchor !== undefined && (
            <section className="tfl-foot-panel" style={panelAnchor} role="dialog" aria-label={t('usageTitle')}>
              <UsagePanel usage={usage} error={error} retry={retry} t={t} />
            </section>
          )}
          <button
            ref={buttonRef}
            type="button"
            className="tfl-foot-button"
            style={{ right: anchor.right, top: anchor.top }}
            aria-label={label}
            aria-haspopup="dialog"
            aria-expanded={open}
            title={label}
            onClick={() => setOpen(value => !value)}
          >
            <UsageRing windows={usage.windows} warning={warning} />
          </button>
        </>
      )}
    </div>
  )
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
  const { usage, error: usageError, retry: retryUsage } = useCodexUsage(state !== null && state.credential.configured)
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

      {signedIn ? <UsagePanel usage={usage} error={usageError} retry={retryUsage} t={t} /> : null}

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
  ctx.slots.inject(SIDEBAR_USAGE_SLOT, () => ctx.slots.register({
    name: SIDEBAR_USAGE_SLOT,
    id: `${NAME}/sidebar-usage`,
    order: 10,
    locale: NS,
  }, SidebarUsage))
}
