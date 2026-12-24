/**
 * Values shared by the Host routes and the browser panel. This module is
 * bundled into both halves, so it must not import Node or React code.
 */

/** HTTP route prefix registered by the Host half. */
export const ROUTE_PREFIX = '/tunefun-custom-model-metadata-enrich'

/** Route naming the eligible user-declared pi-ai providers. */
export const PROVIDERS_ROUTE = `${ROUTE_PREFIX}/providers`

/** Route computing a change preview without writing. */
export const PREVIEW_ROUTE = `${ROUTE_PREFIX}/preview`

/** Route applying the same computation to the provider's user profile. */
export const APPLY_ROUTE = `${ROUTE_PREFIX}/apply`

/** One user-declared custom provider the panel can target. */
export interface ProviderCandidate {
  readonly provider: string
  readonly displayName: string
  readonly api: string
  readonly baseURL: string
  readonly modelCount: number
}

/** One field change the Host would make, or kept because a different value exists. */
export interface ChangeView {
  readonly scope: 'model' | 'provider'
  readonly modelId?: string
  readonly modelIndex?: number
  readonly field: string
  readonly current?: unknown
  readonly next: unknown
}

/** Non-fatal observations from parsing the listing and comparing it to the profile. */
export type IssueView =
  | { readonly kind: 'configured-not-listed'; readonly ids: readonly string[] }
  | { readonly kind: 'listed-not-configured'; readonly count: number }
  | { readonly kind: 'unknown-input-modality'; readonly modelId: string; readonly values: readonly string[] }
  | { readonly kind: 'unknown-reasoning-level'; readonly modelId: string; readonly values: readonly string[] }
  | { readonly kind: 'no-usable-reasoning-levels'; readonly modelId: string }
  | { readonly kind: 'default-reasoning-disagreement'; readonly levels: readonly string[] }
  | {
    readonly kind: 'protocol-mismatch'
    readonly modelIds: readonly string[]
    readonly api: string
    readonly supported: readonly string[]
  }
  | {
    readonly kind: 'unmapped-capability'
    readonly modelId: string
    readonly field: string
    readonly value: string
  }

/** Counts explaining how the endpoint listing maps onto the configured model list. */
export interface PlanCounts {
  readonly configured: number
  readonly listed: number
  readonly matched: number
  readonly notListed: number
  readonly listedOnly: number
}

/**
 * Everything a preview shows. Applying uses the same shape, so the browser
 * renders the applied summary with the same components.
 */
export interface PlanView {
  readonly provider: string
  readonly displayName: string
  readonly api: string
  readonly baseURL: string
  readonly revision: number
  readonly overwrite: boolean
  readonly counts: PlanCounts
  readonly changes: readonly ChangeView[]
  readonly conflicts: readonly ChangeView[]
  readonly issues: readonly IssueView[]
  /**
   * SHA-256 of the plan as previewed. The Host attaches this only to HTTP
   * responses; apply sends it back so an endpoint that changed between
   * preview and confirmation cannot silently apply unreviewed values.
   */
  readonly digest?: string
}
