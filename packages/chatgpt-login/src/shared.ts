/**
 * Values shared by the Host routes and the browser panel. This module is
 * bundled into both halves, so it must not import Node or React code.
 */

/** The model-provider id this plugin's account surface belongs to. */
export const PROVIDER = 'openai-codex'

/** The credential record the pi-ai adapter owns for the OpenAI Codex route. */
export const CREDENTIAL_KEY = 'llm-pi-ai/openai-codex'

/** Absolute HTTP route prefix registered by the Host half. */
export const ROUTE_PREFIX = '/chatgpt-login'

/** Every JSON endpoint this plugin owns, relative to {@link ROUTE_PREFIX}. */
export type ChatGptLoginRoute = 'state' | 'start' | 'answer' | 'cancel' | 'logout'

/** One choice in a flow-owned select prompt. */
export interface PromptOptionView {
  readonly id: string
  readonly label: string
  readonly description?: string
}

/** The prompt the running flow is waiting on, projected without its AbortSignal. */
export interface PromptView {
  readonly id: string
  readonly kind: 'text' | 'secret' | 'select'
  readonly message: string
  readonly placeholder?: string
  readonly options?: readonly PromptOptionView[]
}

/** Lifecycle of the one authorization attempt this page knows about. */
export type AttemptStatus = 'running' | 'authorized' | 'cancelled' | 'failed'

/** The non-secret view of one authorization attempt. */
export interface AttemptView {
  readonly id: string
  readonly status: AttemptStatus
  readonly startedAt: number
  readonly message: string | null
  readonly authUrl: string | null
  readonly code: string | null
  /** A stable non-secret error code; never a library error message. */
  readonly error: string | null
  readonly prompt: PromptView | null
}

/** One sign-in method the installed OpenAI Codex flow offers. */
export interface FlowMethod {
  readonly id: string
  readonly label: string
}

/** The live AuthorizationEntry for the credential record, projected for the UI. */
export interface FlowView {
  readonly available: boolean
  readonly label: string | null
  readonly methods: readonly FlowMethod[]
  readonly inFlight: boolean
}

/** Redacted facts about DSH's stored credential; never its value. */
export interface CredentialView {
  readonly configured: boolean
  readonly kind: string | null
  readonly writable: boolean
  readonly expiresAt: number | null
}

/** Complete state returned by every endpoint, never containing a secret. */
export interface LoginState {
  readonly provider: string
  readonly providerReady: boolean
  readonly flow: FlowView
  readonly credential: CredentialView
  readonly attempt: AttemptView | null
  readonly serverTime: number
  readonly serverSeq: number
}

/** The `{ ok: true, state }` success envelope of the plugin's JSON API. */
export interface ApiSuccess {
  readonly ok: true
  readonly state: LoginState
}

/** The `{ ok: false, error }` failure envelope of the plugin's JSON API. */
export interface ApiFailure {
  readonly ok: false
  readonly error: {
    readonly code: string
    readonly message: string
  }
}

/** Every answer from the plugin's own HTTP routes. */
export type ApiResponse = ApiSuccess | ApiFailure

/** Narrow a JSON value to a plain string-keyed object. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
