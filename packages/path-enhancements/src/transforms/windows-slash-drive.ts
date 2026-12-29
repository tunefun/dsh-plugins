/**
 * Drop leading separators written before a Windows drive letter.
 *
 * Node's win32 path resolution reads `/D:/Projects/app.py` as the current
 * drive's root followed by a directory named `D:`, producing
 * `D:\D:\Projects\app.py`. Windows file names cannot contain `:`, so a drive
 * letter directly after leading separators cannot name a real directory and
 * the spelling is safe to normalize.
 * @module
 */

/** One or more leading separators directly followed by a drive letter and a separator. */
const WINDOWS_SLASH_DRIVE = /^[\\/]+(?=[A-Za-z]:[\\/])/

/**
 * @param path - a path from a model, plugin, or other caller.
 * @param platform - host platform; other platforms leave `/D:/...` alone.
 * @returns the path with the leading separators removed on Windows, unchanged otherwise.
 */
export function normalizeWindowsDrivePath(
  path: string,
  platform: NodeJS.Platform = process.platform,
): string {
  return platform === 'win32' ? path.replace(WINDOWS_SLASH_DRIVE, '') : path
}
