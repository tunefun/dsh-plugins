/**
 * Client half: normalize Windows slash-drive file addresses before the right
 * sidebar opens them, so directory links can hand over to the Files page and
 * reveal the folder under the Session workspace.
 */
import type { Context } from '@deepseek-ai/cordis'
import { fileSessionIdOf, isWindowsRootedPath, normalizeWindowsSessionAddress } from '../shared.ts'
import { normalizeWindowsDrivePath } from '../transforms/windows-slash-drive.ts'

interface SessionLike {
  workingDirectory?: () => string | undefined
}

interface BindingLike {
  session?: SessionLike
}

interface SessionsLike {
  binding?: (sessionId: string) => BindingLike | undefined
  list?: {
    getSnapshot?: () => {
      byId?: Record<string, { cwd?: string; projectionValues?: { workingDirectory?: unknown } }>
    }
  }
}

interface SidebarRightLike {
  openResource: (address: string, options?: unknown) => void
  openResourceIn?: (sessionId: string, address: string, options?: unknown) => void
  openTab?: (kind: string, options?: Record<string, unknown>) => unknown
  openTabIn?: (sessionId: string, kind: string, options?: Record<string, unknown>) => unknown
  mounted?: { getSnapshot?: () => string | undefined }
}

interface ClientContext {
  sidebarRight: SidebarRightLike
  sessions: SessionsLike
  effect: (callback: () => (() => void) | undefined) => unknown
}

function listedCwd(sessions: SessionsLike, sessionId: string): string | undefined {
  try {
    const row = sessions.list?.getSnapshot?.().byId?.[sessionId]
    const projected = row?.projectionValues?.workingDirectory
    return typeof projected === 'string' ? projected : row?.cwd
  } catch {
    return undefined
  }
}

function sessionCwd(sessions: SessionsLike, sessionId: string | undefined): string | undefined {
  if (sessionId === undefined) return undefined
  try {
    const cwd = sessions.binding?.(sessionId)?.session?.workingDirectory?.()
    if (typeof cwd === 'string') return cwd
  } catch {
    // The catalog row below remains a fallback.
  }
  return listedCwd(sessions, sessionId)
}

/** Cordis services required by the Client half. */
export const inject = ['sidebarRight', 'sessions']

/**
 * Wrap the right-sidebar open commands so Windows slash-drive paths become
 * ordinary `D:/...` paths before other Client plugins compare them.
 * @param ctx - client context carrying the sidebar and Session services.
 */
export function apply(ctx: Context): void {
  const client = ctx as unknown as ClientContext
  client.effect(() => {
    const sidebar = client.sidebarRight
    const sessions = client.sessions
    const windowsSession = (sessionId: string | undefined): boolean => (
      isWindowsRootedPath(sessionCwd(sessions, sessionId))
    )
    const normalizeAddress = (address: string): string => {
      const sessionId = fileSessionIdOf(address)
      return sessionId !== undefined && windowsSession(sessionId)
        ? normalizeWindowsSessionAddress(address)
        : address
    }
    const normalizeTabOptions = (
      kind: string,
      options: Record<string, unknown> | undefined,
      sessionId: string | undefined,
    ): Record<string, unknown> | undefined => {
      if (kind !== 'files' || options === undefined || !windowsSession(sessionId)) return options
      const params = options.params
      if (typeof params !== 'object' || params === null) return options
      const path = (params as Record<string, unknown>).path
      if (typeof path !== 'string') return options
      const normalized = normalizeWindowsDrivePath(path, 'win32')
      if (normalized === path) return options
      return { ...options, params: { ...(params as Record<string, unknown>), path: normalized } }
    }

    const originalOpenResource = sidebar.openResource
    const originalOpenResourceIn = sidebar.openResourceIn
    const originalOpenTab = sidebar.openTab
    const originalOpenTabIn = sidebar.openTabIn

    sidebar.openResource = function (this: SidebarRightLike, address: string, options?: unknown): void {
      originalOpenResource.call(this, normalizeAddress(address), options)
    }
    if (originalOpenResourceIn !== undefined) {
      sidebar.openResourceIn = function (
        this: SidebarRightLike,
        sessionId: string,
        address: string,
        options?: unknown,
      ): void {
        originalOpenResourceIn.call(
          this,
          sessionId,
          windowsSession(sessionId) ? normalizeWindowsSessionAddress(address) : address,
          options,
        )
      }
    }
    if (originalOpenTab !== undefined) {
      sidebar.openTab = function (
        this: SidebarRightLike,
        kind: string,
        options?: Record<string, unknown>,
      ): unknown {
        return originalOpenTab.call(this, kind, normalizeTabOptions(kind, options, sidebar.mounted?.getSnapshot?.()))
      }
    }
    if (originalOpenTabIn !== undefined) {
      sidebar.openTabIn = function (
        this: SidebarRightLike,
        sessionId: string,
        kind: string,
        options?: Record<string, unknown>,
      ): unknown {
        return originalOpenTabIn.call(this, sessionId, kind, normalizeTabOptions(kind, options, sessionId))
      }
    }

    return () => {
      sidebar.openResource = originalOpenResource
      if (originalOpenResourceIn !== undefined) sidebar.openResourceIn = originalOpenResourceIn
      if (originalOpenTab !== undefined) sidebar.openTab = originalOpenTab
      if (originalOpenTabIn !== undefined) sidebar.openTabIn = originalOpenTabIn
    }
  })
}
