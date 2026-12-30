/**
 * Path helpers shared by the Host and Client halves.
 * @module
 */
import { normalizeWindowsDrivePath } from './transforms/windows-slash-drive.ts'

/** Address prefix of a file resource scoped to a Session. */
const FILE_SESSION_PREFIX = 'dsh-resource://file/session/'

function decodeSegment(segment: string): string | undefined {
  try {
    return decodeURIComponent(segment)
  } catch {
    return undefined
  }
}

function encodeSegment(segment: string): string {
  return encodeURIComponent(segment).replace(/%3A/gi, ':')
}

/**
 * Whether a path is rooted in a Windows drive or UNC prefix.
 * @param path - a path from a Session directory, when known.
 * @returns `true` for a drive letter followed by a separator, or a leading double separator.
 */
export function isWindowsRootedPath(path: string | undefined): boolean {
  return path !== undefined && (/^[A-Za-z]:[\\/]/.test(path) || path.startsWith('\\\\'))
}

/**
 * Read the Session id from a `dsh-resource://file/session/...` address.
 * @param address - a resource address.
 * @returns the decoded Session id, or `undefined` for another address.
 */
export function fileSessionIdOf(address: string): string | undefined {
  if (!address.startsWith(FILE_SESSION_PREFIX)) return undefined
  const rest = address.slice(FILE_SESSION_PREFIX.length)
  const slash = rest.indexOf('/')
  const idSegment = slash === -1 ? rest : rest.slice(0, slash)
  const id = decodeSegment(idSegment)
  return id === undefined || id === '' ? undefined : id
}

/**
 * Normalize a Windows `/D:/...` path in a Session file address.
 * Other scopes and addresses whose path is not a slash-prefixed drive path
 * are returned unchanged; query and fragment suffixes are preserved.
 * @param address - a resource address.
 * @returns the address with the drive-path spelling normalized.
 */
export function normalizeWindowsSessionAddress(address: string): string {
  if (!address.startsWith(FILE_SESSION_PREFIX)) return address
  const suffixStart = address.search(/[?#]/)
  const head = suffixStart === -1 ? address : address.slice(0, suffixStart)
  const suffix = suffixStart === -1 ? '' : address.slice(suffixStart)
  const rest = head.slice(FILE_SESSION_PREFIX.length)
  const slash = rest.indexOf('/')
  if (slash === -1) return address
  const idSegment = rest.slice(0, slash)
  const decoded = rest.slice(slash + 1).split('/').map(decodeSegment)
  if (decoded.some(segment => segment === undefined)) return address
  const path = (decoded as string[]).join('/')
  const normalized = normalizeWindowsDrivePath(path, 'win32')
  if (normalized === path) return address
  return `${FILE_SESSION_PREFIX}${idSegment}/${normalized.split('/').map(encodeSegment).join('/')}${suffix}`
}
