/**
 * Browser half of the local installer.
 *
 * Adds the Local install tab under Plugins. The page archives a package and
 * hands the archived filename to the Plugins page's own `install` dialog, so
 * DSH runs the application's native installation flow unchanged.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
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
  PruneResult,
} from '../shared.ts'

const NS = 'tunefun.localInstaller' as const
const SLOT = 'plugins.tab' as const

export const inject = ['slots', 'locale']

type Translate = (key: LocaleKey) => string
type Props = PluginTabProps & PropsLocale<typeof NS>
type Notice = ArchiveSaved & { source?: string; cleanup?: { removed: number; failed: number } }
type FilePick = ChangeEvent<HTMLInputElement> | FormEvent<HTMLInputElement>
type Feedback =
  | { kind: 'delete'; row: ArchiveRow }
  | { kind: 'notice'; notice: Notice }
  | { kind: 'error'; message: string }
  | { kind: 'working'; message: string }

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

function FileDetails({ row, t }: { row: Pick<ArchiveRow, 'id' | 'file' | 'path'>; t: Translate }) {
  return (
    <details>
      <summary>{!row.file || row.file === row.id ? `${t('legacy')} · ${t('detail')}` : row.file}</summary>
      <code>{row.path || row.file || row.id}</code>
      <code>SHA-256 · {row.id.slice(0, 64)}</code>
    </details>
  )
}

/**
 * Give this modal Escape, Tab containment and focus restoration while it is the
 * topmost dialog. If DSH opens its own modal above this one, leave keys to it.
 */
function useModalLayer(dialog: RefObject<HTMLDivElement | null>, close: () => void, blocked: boolean): void {
  const closeRef = useRef(close)
  const blockedRef = useRef(blocked)
  closeRef.current = close
  blockedRef.current = blocked

  useLayoutEffect(() => {
    const element = dialog.current
    if (!element) return
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const focusable = 'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href], [tabindex="0"]'
    const initial = element.querySelector<HTMLElement>('[data-autofocus]') ?? element.querySelector<HTMLElement>(focusable) ?? element
    initial.focus({ preventScroll: true })

    const keydown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return
      const modals = [...document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')]
      if (modals.at(-1) !== element) return
      if (event.key === 'Escape') {
        event.preventDefault()
        if (!blockedRef.current && !event.repeat) closeRef.current()
        return
      }
      if (event.key !== 'Tab') return
      const items = [...element.querySelectorAll<HTMLElement>(focusable)].filter(item => !item.closest('[inert], [hidden]'))
      const first = items[0] ?? element
      const last = items.at(-1) ?? element
      const atEdge = event.shiftKey ? document.activeElement === first : document.activeElement === last
      if (document.activeElement === element || !element.contains(document.activeElement) || atEdge) {
        event.preventDefault()
        ;(event.shiftKey ? last : first).focus()
      }
    }
    document.addEventListener('keydown', keydown)
    return () => {
      document.removeEventListener('keydown', keydown)
      if (previous?.isConnected && !previous.closest('[inert], [hidden]')) previous.focus({ preventScroll: true })
    }
  }, [dialog])
}

interface DialogProps {
  feedback: Feedback
  data: ArchiveListing | null
  busy: boolean
  t: Translate
  onClose: () => void
  onDelete: () => void
  onRefresh: () => void
}

/** Centered modal matching the host's modal tokens; one modal for the current operation. */
function FeedbackDialog({ feedback, data, busy, t, onClose, onDelete, onRefresh }: DialogProps) {
  const dialog = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const working = feedback.kind === 'working'
  const locked = busy || working
  const dismiss = () => { if (!locked) onClose() }
  useModalLayer(dialog, onClose, locked)

  // When a refresh or check completes, focus the remaining primary control.
  useLayoutEffect(() => {
    if (busy) return
    const element = dialog.current
    if (element && !element.contains(document.activeElement)) {
      element.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true })
    }
  }, [busy])

  let title = ''
  let body: ReactNode = null
  let footer: ReactNode = null
  let role: 'dialog' | 'alertdialog' = 'dialog'
  let showClose = true

  if (feedback.kind === 'working') {
    title = t('workingTitle')
    showClose = false
    body = (
      <>
        <p>{feedback.message}</p>
        <progress aria-label={t('working')} />
      </>
    )
  } else if (feedback.kind === 'error') {
    title = t('errorTitle')
    role = 'alertdialog'
    body = <p className="error">{feedback.message}</p>
    footer = <button type="button" className="primary" data-autofocus="true" onClick={onClose}>{t('close')}</button>
  } else if (feedback.kind === 'notice') {
    const item = feedback.notice
    const verified = data?.archives.some(row => row.id === item.id && row.active && !row.error) ?? false
    title = t(verified ? 'verifiedTitle' : 'noticeTitle')
    body = (
      <>
        <p className="tf-dialog-package"><strong>{item.name}</strong><span className="version">v{item.version}</span></p>
        <p>{t(verified ? 'done' : 'verify')}</p>
        <small>{item.source || item.name}</small>
        {item.cleanup && item.cleanup.removed > 0 &&
          <small className="status">{t('oldRemoved').replace('{count}', String(item.cleanup.removed))}</small>}
        {item.cleanup && item.cleanup.failed > 0 &&
          <small className="error">{t('oldRemoveFailed').replace('{count}', String(item.cleanup.failed))}</small>}
        {busy && <progress aria-label={t('working')} />}
      </>
    )
    footer = (
      <>
        {!verified && (
          <button type="button" className="primary" disabled={busy} data-autofocus="true" onClick={onRefresh}>
            {t('recheck')}
          </button>
        )}
        <button type="button" disabled={busy} data-autofocus={verified ? 'true' : undefined} onClick={onClose}>
          {t('close')}
        </button>
      </>
    )
  } else {
    const { row } = feedback
    title = t('deleteTitle')
    role = 'alertdialog'
    body = (
      <>
        <p className="tf-dialog-package">
          <strong>{row.name}</strong>
          {row.version && <span className="version">v{row.version}</span>}
        </p>
        <FileDetails row={row} t={t} />
        <p>{t('warning')}</p>
        {busy && <progress aria-label={t('working')} />}
      </>
    )
    footer = (
      <>
        <button type="button" className="error" disabled={busy} data-autofocus="true" onClick={onDelete}>{t('discard')}</button>
        <button type="button" disabled={busy} onClick={onClose}>
          {t('cancel')}
        </button>
      </>
    )
  }

  return createPortal((
    <div className="tf-local tf-modal-layer" role="presentation">
      <div className="tf-modal-mask" aria-hidden="true" onClick={dismiss} />
      <div ref={dialog} tabIndex={-1} className="tf-dialog" role={role} aria-modal="true" aria-labelledby={titleId}>
        <div className="tf-dialog-header">
          <h2 id={titleId}>{title}</h2>
          {showClose && !busy && (
            <button type="button" className="tf-dialog-x" aria-label={t('close')} onClick={onClose}>
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
                <path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </button>
          )}
        </div>
        <div className="tf-dialog-body">{body}</div>
        {footer && <div className="tf-dialog-footer">{footer}</div>}
      </div>
    </div>
  ), document.body)
}

function Tab({ t, install }: Props) {
  const [data, setData] = useState<ArchiveListing | null>(null)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const [pendingCheck, setPendingCheck] = useState<Notice | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const running = useRef(false)

  const refresh = async (): Promise<ArchiveListing> => {
    const snapshot = await api<ArchiveListing>('list')
    setData(snapshot)
    return snapshot
  }

  async function run(fn: () => Promise<void>): Promise<void> {
    if (running.current) return
    running.current = true
    setBusy(true)
    try {
      await fn()
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : ''
      const key: LocaleKey = caught instanceof Error && caught.name === 'TimeoutError'
        ? 'timeout'
        : Object.hasOwn(EN, message) ? message as LocaleKey : 'failed'
      const status = caught instanceof ApiError && caught.status ? ` (HTTP ${caught.status})` : ''
      const detail = key === 'failed' && message && message !== 'failed' ? ` ${message}` : ''
      setFeedback({ kind: 'error', message: t(key) + status + detail })
    } finally {
      setBusy(false)
      setUploading(false)
      running.current = false
    }
  }

  useEffect(() => { void run(async () => { await refresh() }) }, [])

  // Verify the profile automatically once DSH's own install dialog closes.
  async function verifyPending(pending: Notice): Promise<void> {
    setFeedback({ kind: 'working', message: t('verifying') })
    await run(async () => {
      const snapshot = await refresh()
      const verified = snapshot.archives.some(row => row.id === pending.id && row.active && !row.error)
      let cleanup = pending.cleanup
      if (verified) {
        const candidates = snapshot.archives.filter(row =>
          row.id !== pending.id && row.name === pending.name && !row.active && !row.error)
        if (candidates.length > 0) {
          setFeedback({ kind: 'working', message: t('cleaningOld') })
          try {
            const result = await api<PruneResult>('prune', pending.id)
            cleanup = { removed: result.removed.length, failed: result.failed.length }
            if (result.removed.length > 0 || result.failed.length > 0) await refresh()
          } catch {
            cleanup = { removed: 0, failed: candidates.length }
          }
        }
      }
      setFeedback({ kind: 'notice', notice: { ...pending, cleanup } })
    })
  }

  // After handing off to DSH, wait until its own install dialog closes before
  // verifying and showing the result. This avoids stacking two active modals.
  useEffect(() => {
    if (!pendingCheck) return
    let sawDialog = false
    let finished = false
    let fallback: ReturnType<typeof setTimeout> | undefined
    let observer: MutationObserver | undefined
    const finish = () => {
      if (finished) return
      finished = true
      observer?.disconnect()
      if (fallback !== undefined) clearTimeout(fallback)
      setPendingCheck(null)
      void verifyPending(pendingCheck)
    }
    const check = () => {
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) sawDialog = true
      else if (sawDialog) finish()
    }
    observer = new MutationObserver(check)
    observer.observe(document.body, { childList: true, subtree: true })
    check()
    fallback = setTimeout(() => { if (!sawDialog) finish() }, 1500)
    return () => {
      observer?.disconnect()
      if (fallback !== undefined) clearTimeout(fallback)
    }
  }, [pendingCheck])

  const button = (key: LocaleKey, onClick: () => unknown, className = '', disabled = false) => (
    <button type="button" onClick={onClick} disabled={busy || disabled} className={className}>{t(key)}</button>
  )
  const handoff = (row: ArchiveChecked, source?: string) => {
    const pending: Notice = { id: row.id, name: row.name, version: row.version, file: row.file, source }
    setFeedback(null)
    install({ spec: row.path, title: row.name, version: row.version })
    setPendingCheck(pending)
  }
  const archiveAndInstall = (action: 'upload' | 'migrate', value: File | string) => {
    if (typeof value !== 'string') setFile(value)
    setFeedback({ kind: 'working', message: t(action === 'upload' ? 'uploading' : 'working') })
    const task = run(async () => {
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
      const snapshot = await refresh()
      if (snapshot.archives.some(item => item.id === row.id && item.active)) {
        setFeedback({ kind: 'notice', notice: { ...row, source } })
      } else {
        const checked = await api<ArchiveChecked>('check', row.id)
        handoff(checked, source)
      }
    })
    if (typeof value !== 'string') void task.finally(() => setFile(null))
  }
  const installArchived = (row: ArchiveRow) => {
    setFeedback({ kind: 'working', message: t('verifying') })
    void run(async () => {
      const checked = await api<ArchiveChecked>('check', row.id)
      handoff(checked)
    })
  }
  const confirmDelete = () => {
    const current = feedback
    if (current?.kind !== 'delete') return
    void run(async () => {
      await api<{ id: string }>('remove', current.row.id)
      setFeedback(null)
      await refresh()
    })
  }
  const refreshAll = () => {
    void run(async () => { await refresh() })
  }

  const renderSource = (row: LocalSource) => (
    <div className="row" key={row.name}>
      <div className="info">
        <strong>{row.name}</strong>
        <small>{row.path}</small>
        {row.error && <small className="error">{t(row.error)}</small>}
      </div>
      {button('migrate', () => archiveAndInstall('migrate', row.name), '', Boolean(row.error))}
    </div>
  )
  const renderArchive = (row: ArchiveRow) => (
    <div className="row" key={row.id}>
      <div className="info">
        <strong>{row.name}</strong>
        {row.version && <span className="version">v{row.version}</span>}
        <FileDetails row={row} t={t} />
        {row.error && <small className="error">{t(row.error)}</small>}
      </div>
      {!row.error && <span className={row.active ? 'badge used' : 'badge'}>{t(row.active ? 'active' : 'saved')}</span>}
      {!row.active && !row.error && button('install', () => installArchived(row))}
      {!row.active && button('remove', () => setFeedback({ kind: 'delete', row }), 'error')}
    </div>
  )
  const pick = (event: FilePick) => {
    const value = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (value) archiveAndInstall('upload', value)
  }
  const drop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    event.stopPropagation()
    if (!busy && event.dataTransfer.files.length > 0) {
      if (input.current) input.current.value = ''
      archiveAndInstall('upload', event.dataTransfer.files[0])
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
        </div>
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
        {button('refresh', refreshAll)}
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
      {feedback && (
        <FeedbackDialog
          key={feedback.kind}
          feedback={feedback}
          data={data}
          busy={busy}
          t={t}
          onClose={() => setFeedback(null)}
          onDelete={confirmDelete}
          onRefresh={() => {
            if (feedback?.kind === 'notice') void verifyPending(feedback.notice)
            else void run(async () => { await refresh() })
          }}
        />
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
