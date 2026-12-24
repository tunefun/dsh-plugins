/**
 * Client half: a panel at the bottom of Settings → Models that enriches one
 * chosen custom provider's already-configured models from its own
 * `/v1/models` listing. The Host routes own the network request and all
 * reads/writes; this half only presents the plan and asks for confirmation.
 */
import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import type { ChangeEvent } from 'react'
import styles from './styles.module.css'
import {
  APPLY_ROUTE,
  PREVIEW_ROUTE,
  PROVIDERS_ROUTE,
  type ChangeView,
  type IssueView,
  type PlanView,
  type ProviderCandidate,
} from '../shared.ts'
import { EN, ZH, type LocaleKey } from './locales.ts'

declare const __PROVIDER_METADATA_CSS__: string

/** Services this client bundle waits for. */
export const inject = ['slots', 'locale', 'remote']

const NS = 'tunefun-custom-model-metadata-enrich'
const STYLE_ID = '@tunefun/dsh-custom-model-metadata-enrich'
const SLOT = 'settings.models.footer'

type Translate = (key: LocaleKey) => string
type Busy = 'load' | 'preview' | 'apply' | null

interface PanelProps {
  t?: Translate
  subscribe?: (listener: () => void) => () => void
}

interface RequestFailure extends Error {
  code?: string
  status?: number
}

type RequestEnvelope<T> = T & { ok: true }

/**
 * Install the panel stylesheet as a plugin-owned style element. The loader
 * removes it when the bundle unloads, just like a compiled CSS-module sheet.
 */
function installStyles(): () => void {
  const element = document.createElement('style')
  element.setAttribute('data-plugin', STYLE_ID)
  element.setAttribute('data-plugin-css', STYLE_ID)
  element.textContent = __PROVIDER_METADATA_CSS__
  document.head.append(element)
  return () => {
    element.remove()
  }
}

/** Absolute route URL that works both on the Web origin and the Desktop app scheme. */
function routeUrl(route: string): string {
  const base = typeof document === 'object' && typeof document.baseURI === 'string'
    ? document.baseURI
    : window.location.href
  return new URL(route, base).href
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function fill(template: string, values: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{([a-zA-Z][a-zA-Z0-9]*)\}/g, (match, key: string) => {
    const value = values[key]
    return value === undefined ? match : String(value)
  })
}

function shortList(values: readonly string[], limit = 8): string {
  if (values.length <= limit) return values.join(', ')
  return `${values.slice(0, limit).join(', ')}, … (+${String(values.length - limit)})`
}

async function requestJson<T>(route: string, init?: RequestInit): Promise<RequestEnvelope<T>> {
  const response = await fetch(routeUrl(route), {
    ...init,
    headers: {
      accept: 'application/json',
      ...init?.body === undefined ? {} : { 'content-type': 'application/json' },
      ...init?.headers,
    },
  })
  let body: unknown
  try {
    body = await response.json()
  } catch {
    const failure = new Error(`HTTP ${String(response.status)}`) as RequestFailure
    failure.status = response.status
    throw failure
  }
  if (
    !response.ok
    || typeof body !== 'object'
    || body === null
    || (body as { ok?: unknown }).ok !== true
  ) {
    const payload = typeof body === 'object' && body !== null
      ? body as { message?: unknown; code?: unknown }
      : {}
    const failure = new Error(
      typeof payload.message === 'string' ? payload.message : `HTTP ${String(response.status)}`,
    ) as RequestFailure
    if (typeof payload.code === 'string') failure.code = payload.code
    failure.status = response.status
    throw failure
  }
  return body as RequestEnvelope<T>
}

function fieldLabel(field: string, t: Translate): string {
  switch (field) {
    case 'name':
      return t('fieldName')
    case 'contextWindow':
      return t('fieldContextWindow')
    case 'maxTokens':
      return t('fieldMaxTokens')
    case 'input':
      return t('fieldInput')
    case 'reasoningEfforts':
      return t('fieldReasoningEfforts')
    case 'compat.supportsMidConvoSystemMessages':
      return t('fieldCompatSystem')
    case 'compat.supportsMidConvoToolChanges':
      return t('fieldCompatTools')
    case 'reasoning':
      return t('fieldReasoning')
    default:
      return field
  }
}

function formatValue(value: unknown, t: Translate): string {
  if (value === undefined) return t('unset')
  if (value === null) return 'null'
  if (Array.isArray(value)) {
    return value.length === 0
      ? '[]'
      : value.map(item => typeof item === 'string' ? item : JSON.stringify(item)).join(', ')
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number') return String(value)
  if (typeof value === 'string') return value
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
    if (entries.length === 0) return '{}'
    if (entries.every(([, entry]) => typeof entry === 'string' || entry === null)) {
      return entries
        .map(([key, entry]) => entry === null ? key : `${key} → ${String(entry)}`)
        .join(', ')
    }
    return JSON.stringify(value)
  }
  return String(value)
}

function issueText(issue: IssueView, t: Translate): string {
  switch (issue.kind) {
    case 'configured-not-listed':
      return fill(t('issueConfiguredNotListed'), { models: shortList(issue.ids) })
    case 'listed-not-configured':
      return fill(t('issueListedNotConfigured'), { count: issue.count })
    case 'unknown-input-modality':
      return fill(t('issueUnknownInput'), {
        model: issue.modelId,
        values: shortList(issue.values),
      })
    case 'unknown-reasoning-level':
      return fill(t('issueUnknownReasoning'), {
        model: issue.modelId,
        values: shortList(issue.values),
      })
    case 'no-usable-reasoning-levels':
      return fill(t('issueNoReasoning'), { model: issue.modelId })
    case 'default-reasoning-disagreement':
      return fill(t('issueDefaultDisagreement'), { levels: shortList(issue.levels) })
    case 'protocol-mismatch':
      return fill(t('issueProtocolMismatch'), {
        api: issue.api,
        models: shortList(issue.modelIds),
      })
    case 'unmapped-capability':
      return fill(t('issueUnmappedCapability'), {
        model: issue.modelId,
        field: issue.field,
        value: issue.value,
      })
  }
}

interface ChangeGroup {
  readonly key: string
  readonly title: string | undefined
  readonly items: ChangeView[]
}

function groupChanges(changes: readonly ChangeView[]): ChangeGroup[] {
  const groups = new Map<string, ChangeGroup>()
  for (const change of changes) {
    const key = change.scope === 'provider' ? '__provider__' : (change.modelId ?? `#${String(change.modelIndex ?? 0)}`)
    let group = groups.get(key)
    if (group === undefined) {
      group = {
        key,
        title: change.scope === 'provider' ? undefined : change.modelId,
        items: [],
      }
      groups.set(key, group)
    }
    group.items.push(change)
  }
  return [...groups.values()]
}

function ChangeGroups({ changes, t, conflict }: {
  changes: readonly ChangeView[]
  t: Translate
  conflict: boolean
}) {
  const groups = useMemo(() => groupChanges(changes), [changes])
  return (
    <div className={conflict ? `${styles.scrollBox} ${styles.conflictBox}` : styles.scrollBox}>
      {groups.map((group) => (
        <div key={group.key} className={styles.modelGroup}>
          <div className={styles.modelName}>{group.title ?? t('providerDefaultGroup')}</div>
          <ul className={styles.changeList}>
            {group.items.map((change, index) => (
              <li key={`${change.field}:${String(index)}`} className={styles.changeRow}>
                <span className={styles.fieldName}>{fieldLabel(change.field, t)}</span>
                <span className={styles.delta}>
                  <span className={styles.oldValue}>{formatValue(change.current, t)}</span>
                  {' → '}
                  <span className={styles.newValue}>{formatValue(change.next, t)}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}

function PlanDetails({ plan, t, applied }: {
  plan: PlanView
  t: Translate
  applied: boolean
}) {
  return (
    <div className={styles.plan}>
      <p className={styles.counts} aria-live="polite">
        {fill(t('counts'), {
          configured: plan.counts.configured,
          listed: plan.counts.listed,
          matched: plan.counts.matched,
          notListed: plan.counts.notListed,
        })}
      </p>
      {plan.changes.length > 0
        ? (
          <>
            <p className={styles.groupTitle}>
              {fill(t(applied ? 'appliedChangesHeading' : 'changesHeading'), { count: plan.changes.length })}
            </p>
            <ChangeGroups changes={plan.changes} t={t} conflict={false} />
          </>
        )
        : <p className={styles.hint}>{t('noChanges')}</p>}
      {plan.conflicts.length > 0
        ? (
          <>
            <p className={styles.groupTitle}>
              {fill(t('conflictsHeading'), { count: plan.conflicts.length })}
            </p>
            <ChangeGroups changes={plan.conflicts} t={t} conflict />
            {!plan.overwrite ? <p className={styles.hint}>{t('conflictsHint')}</p> : null}
          </>
        )
        : null}
      {plan.issues.length > 0
        ? (
          <>
            <p className={styles.groupTitle}>{t('issuesHeading')}</p>
            <ul className={styles.issueList}>
              {plan.issues.map((issue, index) => (
                <li key={`${issue.kind}:${String(index)}`}>{issueText(issue, t)}</li>
              ))}
            </ul>
          </>
        )
        : null}
    </div>
  )
}

/**
 * The Models-page footer panel. With no providers the seam still renders a
 * short explanation, so a first-time user knows where providers come from.
 */
export function ProviderMetadataPanel(props: PanelProps) {
  const t: Translate = props.t ?? ((key: LocaleKey) => EN[key])
  const titleId = useId()
  const selectId = useId()
  const [providers, setProviders] = useState<ProviderCandidate[] | undefined>(undefined)
  const [loadError, setLoadError] = useState<string | undefined>(undefined)
  const [selected, setSelected] = useState('')
  const [overwrite, setOverwrite] = useState(false)
  const [busy, setBusy] = useState<Busy>(null)
  const [error, setError] = useState<string | undefined>(undefined)
  const [preview, setPreview] = useState<PlanView | undefined>(undefined)
  const [result, setResult] = useState<{
    kind: 'applied' | 'noop'
    plan: PlanView
  } | undefined>(undefined)

  const loadProviders = useCallback(async (
    failureKey: 'providersLoadFailed' | 'refreshFailed' = 'providersLoadFailed',
  ): Promise<void> => {
    try {
      const response = await requestJson<{ providers: ProviderCandidate[] }>(
        PROVIDERS_ROUTE,
        { headers: { accept: 'application/json' } },
      )
      const list = Array.isArray(response.providers) ? response.providers : []
      setProviders(list)
      setLoadError(undefined)
      setSelected(current =>
        list.some(candidate => candidate.provider === current) ? current : (list[0]?.provider ?? ''))
    } catch (error: unknown) {
      setLoadError(fill(t(failureKey), { message: messageOf(error) }))
    }
  }, [t])

  useEffect(() => {
    void loadProviders()
  }, [loadProviders])

  useEffect(() => {
    if (props.subscribe === undefined) return undefined
    return props.subscribe(() => {
      // A pushed settings change makes a visible preview stale even when the
      // provider id still exists. Hide it now so Apply cannot sit beside an
      // outdated plan; the Host's revision and digest checks remain the guard.
      setPreview(undefined)
      void loadProviders()
    })
  }, [props.subscribe, loadProviders])

  // A pushed settings update can remove or rename the selected provider. Do
  // not leave a preview for one provider displayed against another.
  useEffect(() => {
    if (preview !== undefined && preview.provider !== selected) setPreview(undefined)
    if (result !== undefined && result.plan.provider !== selected) setResult(undefined)
  }, [selected, preview, result])

  const selectedCandidate = useMemo(
    () => providers?.find(candidate => candidate.provider === selected),
    [providers, selected],
  )
  const loadingInitial = providers === undefined && loadError === undefined
  const busyNow = busy !== null || loadingInitial

  const resetOutcome = (): void => {
    setError(undefined)
    setPreview(undefined)
    setResult(undefined)
  }

  const refresh = async (): Promise<void> => {
    setBusy('load')
    resetOutcome()
    try {
      await loadProviders('refreshFailed')
    } finally {
      setBusy(null)
    }
  }

  const previewChanges = async (): Promise<void> => {
    if (selected.length === 0) return
    setBusy('preview')
    setError(undefined)
    setPreview(undefined)
    setResult(undefined)
    try {
      const response = await requestJson<{ plan: PlanView }>(PREVIEW_ROUTE, {
        method: 'POST',
        body: JSON.stringify({ provider: selected, overwrite }),
      })
      setPreview(response.plan)
    } catch (error: unknown) {
      setError(fill(t('previewFailed'), { message: messageOf(error) }))
    } finally {
      setBusy(null)
    }
  }

  const applyChanges = async (): Promise<void> => {
    if (preview === undefined) return
    setBusy('apply')
    setError(undefined)
    try {
      const response = await requestJson<{ applied: boolean; plan: PlanView }>(APPLY_ROUTE, {
        method: 'POST',
        body: JSON.stringify({
          provider: preview.provider,
          overwrite: preview.overwrite,
          expectedRevision: preview.revision,
          expectedDigest: preview.digest,
        }),
      })
      setPreview(undefined)
      setResult({ kind: response.applied ? 'applied' : 'noop', plan: response.plan })
    } catch (error: unknown) {
      if (error instanceof Error && (error as RequestFailure).code === 'conflict') {
        setError(t('conflict'))
        setPreview(undefined)
      } else if (error instanceof Error && (error as RequestFailure).code === 'preview-stale') {
        setError(t('previewStale'))
        setPreview(undefined)
      } else {
        setError(fill(t('applyFailed'), { message: messageOf(error) }))
      }
    } finally {
      setBusy(null)
    }
  }

  return (
    <section className={styles.card} aria-labelledby={titleId} aria-busy={busyNow}>
      <div className={styles.header}>
        <div className={styles.heading}>
          <h3 id={titleId} className={styles.title}>{t('title')}</h3>
          <p className={styles.intro}>{t('intro')}</p>
        </div>
        <button
          type="button"
          className={styles.linkButton}
          disabled={busyNow}
          onClick={() => { void refresh() }}
        >
          {busy === 'load' ? t('refreshing') : t('refresh')}
        </button>
      </div>
      {loadError !== undefined ? <p className={styles.error} role="alert">{loadError}</p> : null}
      {providers === undefined
        ? (
          loadError === undefined
            ? <p className={styles.hint} role="status">{t('loadingProviders')}</p>
            : null
        )
        : providers.length === 0
          ? <p className={styles.hint}>{t('noProviders')}</p>
          : (
            <>
              <div className={styles.field}>
                <label className={styles.label} htmlFor={selectId}>{t('providerLabel')}</label>
                <select
                  id={selectId}
                  className={styles.select}
                  value={selected}
                  disabled={busyNow}
                  onChange={(event: ChangeEvent<HTMLSelectElement>) => {
                    setSelected(event.target.value)
                    resetOutcome()
                  }}
                >
                  {providers.map(candidate => (
                    <option key={candidate.provider} value={candidate.provider}>
                      {candidate.displayName === candidate.provider
                        ? candidate.provider
                        : `${candidate.displayName} (${candidate.provider})`}
                    </option>
                  ))}
                </select>
                {selectedCandidate !== undefined
                  ? (
                    <p className={styles.meta}>
                      {fill(t('providerDetail'), {
                        api: selectedCandidate.api,
                        models: selectedCandidate.modelCount,
                        baseURL: selectedCandidate.baseURL,
                      })}
                    </p>
                  )
                  : null}
              </div>
              <label className={styles.checkRow}>
                <input
                  type="checkbox"
                  checked={overwrite}
                  disabled={busyNow}
                  onChange={(event: ChangeEvent<HTMLInputElement>) => {
                    setOverwrite(event.target.checked)
                    resetOutcome()
                  }}
                />
                <span>{t('overwrite')}</span>
              </label>
              <p className={styles.hint}>{t('overwriteHint')}</p>
              <div className={styles.actions}>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  disabled={busyNow || selected.length === 0}
                  onClick={() => { void previewChanges() }}
                >
                  {busy === 'preview' ? t('previewing') : t('preview')}
                </button>
                {preview !== undefined && preview.changes.length > 0
                  ? (
                    <button
                      type="button"
                      className={styles.primaryButton}
                      disabled={busyNow}
                      onClick={() => { void applyChanges() }}
                    >
                      {busy === 'apply' ? t('applying') : t('apply')}
                    </button>
                  )
                  : null}
              </div>
              {error !== undefined ? <p className={styles.error} role="alert">{error}</p> : null}
              {result !== undefined
                ? (
                  <>
                    <p
                      className={result.kind === 'applied' ? styles.success : styles.hint}
                      role="status"
                      aria-live="polite"
                    >
                      {result.kind === 'applied' ? t('applied') : t('applyNoop')}
                    </p>
                    <PlanDetails plan={result.plan} t={t} applied={result.kind === 'applied'} />
                  </>
                )
                : null}
              {preview !== undefined ? <PlanDetails plan={preview} t={t} applied={false} /> : null}
            </>
          )}
    </section>
  )
}

/**
 * Register copy, styles and the footer panel. The slot injector waits for the
 * Models page's slot declaration and withdraws the panel with it.
 */
export function apply(ctx: any): void {
  ctx.effect(() => ctx.locale.register(NS, { en: EN, zh: ZH }), 'custom-model-metadata-enrich: locale')
  ctx.effect(installStyles, 'custom-model-metadata-enrich: styles')

  const listeners = new Set<() => void>()
  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }
  ctx.effect(() => {
    const notify = (): void => {
      for (const listener of [...listeners]) listener()
    }
    const offSettings = ctx.remote?.$on?.('settings/document-updated', notify)
    const offAdapters = ctx.remote?.$on?.('llm/adapters-updated', notify)
    return () => {
      if (typeof offSettings === 'function') offSettings()
      if (typeof offAdapters === 'function') offAdapters()
    }
  }, 'custom-model-metadata-enrich: provider list refresh')

  ctx.slots.inject(SLOT, () => ctx.slots.register({
    name: SLOT,
    id: '@tunefun/dsh-custom-model-metadata-enrich/footer',
    order: 20,
    locale: NS,
    inject: () => ({ subscribe }),
  }, ProviderMetadataPanel))
}
