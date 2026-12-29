/**
 * Ordered set of safe, unambiguous path-string normalizations.
 *
 * Every transform is a pure function: it turns a spelling the platform cannot
 * mean literally into the spelling the filesystem resolves, without changing
 * the meaning of any valid path. Add a transform here only when it is
 * unambiguous on its platform and needs no per-user opt-in. A heuristic or a
 * behavior-changing enhancement belongs in a separate, explicitly enabled
 * plugin instead.
 * @module
 */
import { normalizeWindowsDrivePath } from './windows-slash-drive.ts'

/**
 * Apply every path normalization in order.
 * @param path - a path from a model, plugin, or other caller.
 * @param platform - host platform; transforms for other platforms leave the path alone.
 * @returns the normalized path.
 */
export function normalizePath(
  path: string,
  platform: NodeJS.Platform = process.platform,
): string {
  return normalizeWindowsDrivePath(path, platform)
}
