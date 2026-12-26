/**
 * Host half of the local installer.
 *
 * Registers one owner-only JSON route for archiving and inspecting local DSH
 * packages. Installation itself is left to DSH's native plugin manager: this
 * bundle only hands it the verified path of the archived copy.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { Archive } from './archive.ts'
import type { ArchiveAction, ArchiveErrorCode } from './shared.ts'

export { Archive } from './archive.ts'

export const inject = ['webServer', 'profileContext']

/** The current profile directory service is supplied by the desktop/CLI host. */
type HostContext = Context & { profileContext: { dir: string } }

const ROUTE = '/tunefun-local-installer'
const header = (req: IncomingMessage, name: string): string | undefined => {
  const value = req.headers[name]
  return typeof value === 'string' ? value : undefined
}

/** Read a request body without imposing an extra size limit. */
async function body(req: IncomingMessage): Promise<Buffer> {
  const parts: Buffer[] = []
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    parts.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk as Buffer)
  }
  return Buffer.concat(parts)
}

const KNOWN_ERRORS = new Set<ArchiveErrorCode>(['invalid', 'changed', 'corrupt', 'mismatch', 'inUse', 'missing', 'failed'])

export function apply(ctx: HostContext): void {
  const archive = new Archive(ctx.profileContext.dir)
  let busy = false

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: ROUTE,
    auth: 'required',
    async handler(req: IncomingMessage, res: ServerResponse, peer) {
      const send = (status: number, value: unknown): void => {
        res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
        res.end(JSON.stringify(value))
      }
      if (peer?.principal.kind !== 'owner') return send(403, { error: 'denied' })
      if (req.method !== 'POST') return send(405, { error: 'invalid' })
      // The Desktop forwarder can omit Fetch Metadata. DSH authenticates the
      // peer; also require a non-simple header (no CORS preflight is accepted).
      const action = header(req, 'x-tunefun-action')
      const site = header(req, 'sec-fetch-site')
      const origin = header(req, 'origin')
      const socket = req.socket as { encrypted?: boolean }
      if (!action || (site !== undefined && site !== 'same-origin') ||
          (origin !== undefined && origin !== ctx.webServer.getOrigin() &&
            origin !== `${socket.encrypted ? 'https' : 'http'}://${req.headers.host}`)) {
        return send(403, { error: 'originDenied' })
      }
      if (busy) return send(409, { error: 'busy' })
      busy = true
      try {
        if (action === 'upload') {
          const original = header(req, 'x-tunefun-filename') ?? ''
          return send(200, await archive.save(await body(req), undefined, decodeURIComponent(original)))
        }
        if (action === 'list') return send(200, await archive.list())
        if (!['check', 'migrate', 'remove', 'prune'].includes(action)) return send(400, { error: 'invalid' })
        const target = (await body(req)).toString()
        return send(200, await archive[action as Exclude<ArchiveAction, 'upload' | 'list'>](target))
      } catch (error) {
        req.resume()
        const message = error instanceof Error ? error.message : undefined
        const code = errorCode(error)
        const failure: ArchiveErrorCode = message && KNOWN_ERRORS.has(message as ArchiveErrorCode)
          ? message as ArchiveErrorCode : code === 'ENOENT' ? 'missing' : 'failed'
        return send(400, { error: failure })
      } finally { busy = false }
    },
  }))
}

function errorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : undefined
}
