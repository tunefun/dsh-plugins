/**
 * Browser half of the local installer.
 *
 * Adds the Local install tab under Plugins. The page archives a package and
 * hands the archived filename to the Plugins page's own `install` dialog, so
 * DSH runs the application's native installation flow unchanged.
 */
import { useEffect, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { PluginTabProps } from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
import { EN, ZH, type LocaleKey } from './locales.ts'
import type {
  ArchiveAction,
  ArchiveChecked,
  ArchiveListing,
  ArchiveRow,
  ArchiveSaved,
  LocalSource,
} from '../shared.ts'

const NS = 'tunefun.localInstaller' as const
const SLOT = 'plugins.tab' as const

export const inject = ['slots', 'locale']

type Translate = (key: LocaleKey) => string
type Props = PluginTabProps & PropsLocale<typeof NS>
type Review = ArchiveRow & { source?: string; remove?: boolean }
type Notice = ArchiveSaved & { source?: string }
type FilePick = ChangeEvent<HTMLInputElement> | FormEvent<HTMLInputElement>

/** One failed call to the plugin's owner-only archive service. */
class ApiError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

/**
 * Send one action to the Host. `body` is the raw file for `upload`, a string ID
 * or dependency name for the other mutations, and absent for `list`.
 */
async function api<T>(action: ArchiveAction, body?: BodyInit, filename?: string): Promise<T> {
  const headers: Record<string, string> = { 'x-tunefun-action': action }
  if (filename) headers['x-tunefun-filename'] = encodeURIComponent(filename)
  const response = await fetch('/tunefun-local-installer', {
    method: 'POST',
    mode: 'same-origin',
    credentials: 'same-origin',
    headers,
    body,
    signal: AbortSignal.timeout(60000),
  })
  const data: unknown = await response.json().catch(() => null)
  if (data === null || typeof data !== 'object') throw new ApiError('response', response.status)
  if (!response.ok) {
    const code = (data as { error?: unknown }).error
    throw new ApiError(typeof code === 'string' ? code : 'response', response.status)
  }
  return data as T
}

function Tab({ t, install }: Props) {
  const [data, setData] = useState<ArchiveListing | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [review, setReview] = useState<Review | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const running = useRef(false)

  const refresh = async (): Promise<ArchiveListing> => {
    setData(null)
    const snapshot = await api<ArchiveListing>('list')
    setData(snapshot)
    return snapshot
  }
  const verified = notice !== null && (data?.archives.some(row => row.id === notice.id && row.active && !row.error) ?? false)

  async function run(fn: () => Promise<void>): Promise<void> {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : ''
      const key: LocaleKey = caught instanceof Error && caught.name === 'TimeoutError'
        ? 'timeout'
        : Object.hasOwn(EN, message) ? message as LocaleKey : 'failed'
      const status = caught instanceof ApiError && caught.status ? ` (HTTP ${caught.status})` : ''
      const detail = key === 'failed' && message && message !== 'failed' ? ` ${message}` : ''
      setError(t(key) + status + detail)
    } finally {
      setBusy(false)
      setUploading(false)
      running.current = false
    }
  }

  useEffect(() => { void run(async () => { await refresh() }) }, [])
  useEffect(() => { if (review || error || notice) panel.current?.focus() }, [review, error, notice, verified])

  const button = (key: LocaleKey, onClick: () => unknown, className = '', disabled = false) => (
    <button type="button" onClick={onClick} disabled={busy || disabled} className={className}>{t(key)}</button>
  )
  const select = (value?: File | null) => {
    setReview(null)
    setNotice(null)
    setFile(value ?? null)
    setError('')
  }
  const preview = (action: 'upload' | 'migrate', value: File | string) => run(async () => {
    setReview(null)
    setNotice(null)
    let row: ArchiveSaved
    let source: string | undefined
    if (typeof value === 'string') {
      row = await api<ArchiveSaved>(action, value)
      source = data?.local.find(item => item.name === value)?.path
    } else {
      setUploading(true)
      row = await api<ArchiveSaved>(action, await value.arrayBuffer(), value.name)
      source = value.name
    }
    setReview({ ...row, active: false, source })
    const snapshot = await refresh()
    if (snapshot.archives.some(item => item.id === row.id && item.active)) {
      setReview(null)
      setNotice({ ...row, source })
    }
  })
  const confirm = () => run(async () => {
    if (!review) return
    if (review.remove) {
      await api<{ id: string }>('remove', review.id)
      setReview(null)
      await refresh()
      return
    }
    const row = await api<ArchiveChecked>('check', review.id)
    install({ spec: row.path, title: row.name, version: row.version })
    setReview(null)
    setNotice({ id: row.id, name: row.name, version: row.version, file: row.file, source: review.source })
  })
  const details = (row: Pick<ArchiveRow, 'id' | 'file' | 'path'>) => (
    <details>
      <summary>{!row.file || row.file === row.id ? `${t('legacy')} · ${t('detail')}` : row.file}</summary>
      <code>{row.path || row.file || row.id}</code>
      <code>SHA-256 · {row.id.slice(0, 64)}</code>
    </details>
  )
  const renderSource = (row: LocalSource) => (
    <div className="row" key={row.name}>
      <div className="info">
        <strong>{row.name}</strong>
        <small>{row.path}</small>
        {row.error && <small className="error">{t(row.error)}</small>}
      </div>
      {button('migrate', () => preview('migrate', row.name), '', Boolean(row.error))}
    </div>
  )
  const renderArchive = (row: ArchiveRow) => (
    <div className="row" key={row.id}>
      <div className="info">
        <strong>{row.name}</strong>
        {row.version && <span className="version">v{row.version}</span>}
        {details(row)}
        {row.error && <small className="error">{t(row.error)}</small>}
      </div>
      {!row.error && <span className={row.active ? 'badge used' : 'badge'}>{t(row.active ? 'active' : 'saved')}</span>}
      {!row.active && !row.error && button('install', () => setReview({ ...row }))}
      {!row.active && button('remove', () => setReview({ ...row, remove: true }), 'error', notice?.id === row.id)}
    </div>
  )
  const pick = (event: FilePick) => select(event.currentTarget.files?.[0])
  const drop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    event.stopPropagation()
    if (!busy && event.dataTransfer.files.length > 0) {
      if (input.current) input.current.value = ''
      select(event.dataTransfer.files[0])
    }
  }

  return (
    <section className="tf-local" aria-label={t('tab')}>
      <p>{t('intro')}</p>
      <div className="dropzone" onDragOver={event => event.preventDefault()} onDrop={drop}>
        <span className="glyph" aria-hidden="true">
          <svg width="24" height="24" viewBox="0 0 24 24" stroke="currentColor" fill="none" strokeWidth={1.7}
            strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 15V3m-5 5 5-5 5 5M4 14v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4" />
          </svg>
        </span>
        <div className="info" role="status">
          <strong>{file ? file.name : t('drop')}</strong>
          <small>{uploading ? t('uploading') : file ? `${(file.size / 1024).toFixed(1)} KiB` : t('formats')}</small>
        </div>
        <div className="actions">
          <label className={file ? 'pick' : 'pick primary'}>
            {t(file ? 'replace' : 'choose')}
            <input type="file" ref={input} accept=".tgz,.tar.gz,.gz" disabled={busy} onInput={pick} onChange={pick} />
          </label>
          {file && button('migrate', () => preview('upload', file), 'primary')}
        </div>
      </div>
      {busy && <progress aria-label={t('tab')} />}
      <div ref={panel} tabIndex={-1}>
        {error && <p role="alert" className="error">{error}</p>}
        {notice && (
          <div role="status" className="review">
            <strong>{notice.name}  v{notice.version}</strong>
            <p className="status">{t(verified ? 'done' : 'verify')} {notice.source || notice.name}</p>
            <div className="actions">
              {!verified && button('refresh', () => run(async () => { await refresh() }), 'primary')}
              {button('close', () => setNotice(null))}
            </div>
          </div>
        )}
        {review && (
          <div className="review">
            <strong>{review.name}{review.version && `  v${review.version}`}</strong>
            {!review.remove && data?.local.some(item => item.name === review.name) &&
              <p className="status">{t('existing')}</p>}
            {details(review)}
            <p>{t(review.remove ? 'warning' : 'trust')}</p>
            <div className="actions">
              {button(review.remove ? 'discard' : 'confirm', confirm, review.remove ? 'error' : 'primary')}
              {button('cancel', () => setReview(null))}
            </div>
          </div>
        )}
      </div>
      {data && data.local.length > 0 && (
        <div>
          <div className="head">
            <h3>{t('local')}</h3>
            <span className="badge">{data.local.length}</span>
          </div>
          {data.local.map(renderSource)}
        </div>
      )}
      <div className="head">
        <h3>{t('history')}</h3>
        {data && <span className="badge">{data.archives.length}</span>}
        {button('refresh', () => run(async () => { setReview(null); await refresh() }))}
      </div>
      {data && (
        <div>
          <p>{data.archives.length ? t('keep') : t('empty')}</p>
          {[...data.archives]
            .sort((a, b) => a.name.localeCompare(b.name) || Number(b.active) - Number(a.active))
            .map(renderArchive)}
          <small className="storage">{t('storage')}: {data.dir}</small>
        </div>
      )}
    </section>
  )
}

export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(NS, { en: EN, zh: ZH }))
  const translate = ctx.locale.bind(NS)
  const t: Translate = key => translate(key)
  ctx.slots.inject(SLOT, () => ctx.slots.register({
    name: SLOT,
    id: 'tunefun-local-installer',
    order: 30,
    locale: NS,
    label: () => t('tab'),
  }, Tab))
}
