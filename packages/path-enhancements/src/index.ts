/**
 * Safe path-string enhancements for the active DSH filesystem provider.
 *
 * Each enhancement lives under `transforms/` as a pure function; the current
 * set accepts Windows paths written with a leading slash before the drive
 * letter, such as `/D:/Projects/app.py`. The plugin wraps `ctx.fs` in place
 * rather than replacing its provider: the shipped provider (for example the
 * sandboxed local filesystem) keeps owning the service, and only its raw-path
 * entry points run the transform chain. Disposing the plugin restores the
 * original methods.
 * @module @tunefun/dsh-path-enhancements
 */
import type { Context } from '@deepseek-ai/cordis'
import type { FileSystem, FsPathInfo, FsTarget } from '@deepseek-ai/dsh-fs'
import { normalizePath } from './transforms/index.ts'

export { normalizePath }
export { fileSessionIdOf, isWindowsRootedPath, normalizeWindowsSessionAddress } from './shared.ts'

/** Cordis symbol under which a traceable service proxy exposes its target. */
const CORDIS_ORIGINAL = Symbol.for('cordis.original')

/**
 * Reach the service instance behind Cordis's traceable proxy.
 * @param service - the proxy seen as `ctx.fs`.
 * @returns the underlying service instance that owns the methods.
 */
function unwrapService(service: FileSystem): FileSystem {
  let current: unknown = service
  for (let depth = 0; depth < 4; depth += 1) {
    const next = (current as unknown as Record<symbol, unknown>)[CORDIS_ORIGINAL]
    if (next === undefined || next === current) break
    current = next
  }
  return current as FileSystem
}

/** Services required by the plugin. */
export const inject = ['fs']

/** Stable Loader identity. */
export const name = 'path-enhancements'

/**
 * Wrap the active filesystem provider's raw-path entry points.
 * @param ctx - context carrying the filesystem service.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => {
    const service = unwrapService(ctx.fs)
    const originalResolve = service.resolve
    const originalLstat = service.lstat
    const originalHostPath = service.processPathFromHostPath

    service.resolve = function (
      this: FileSystem,
      path: string,
      opts?: { cwd?: string; signal?: AbortSignal },
    ): Promise<FsTarget> {
      return originalResolve.call(this, normalizePath(path), opts)
    }
    service.lstat = function (
      this: FileSystem,
      path: string,
      opts?: { cwd?: string },
      signal?: AbortSignal,
    ): Promise<FsPathInfo | undefined> {
      return originalLstat.call(this, normalizePath(path), opts, signal)
    }
    service.processPathFromHostPath = function (
      this: FileSystem,
      hostPath: string,
    ): string | undefined {
      return originalHostPath.call(this, normalizePath(hostPath))
    }

    return () => {
      service.resolve = originalResolve
      service.lstat = originalLstat
      service.processPathFromHostPath = originalHostPath
    }
  })
}
