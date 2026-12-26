/** Wire types shared by the Host archive service and its browser page. */

/** Package identity read from the archive's `package/package.json`. */
export interface ArchiveMeta {
  name: string
  version: string
}

/** An archive stored in the profile. `id` is always the SHA-256 of its bytes. */
export interface ArchiveSaved extends ArchiveMeta {
  id: string
  file: string
}

/** A verified archive copy with the absolute path handed to DSH. */
export interface ArchiveChecked extends ArchiveSaved {
  path: string
}

/** One entry in the archive history. Broken copies keep their identity and reason. */
export interface ArchiveRow {
  id: string
  name: string
  file: string
  active: boolean
  version?: string
  path?: string
  error?: 'missing' | 'corrupt'
}

/** A profile dependency that still points at a local archive outside the archive directory. */
export interface LocalSource {
  name: string
  path: string
  error?: 'missing'
}

/** Response of the `list` action. */
export interface ArchiveListing {
  dir: string
  local: LocalSource[]
  archives: ArchiveRow[]
}

/** Result of removing archived copies of a package superseded by a verified install. */
export interface PruneResult {
  removed: string[]
  failed: string[]
}

/** Native DSH install target passed to the Plugins page. */
export interface InstallTarget {
  spec: string
  title: string
  version: string
}

/** Actions accepted by the Host route (sent in `x-tunefun-action`). */
export type ArchiveAction = 'upload' | 'list' | 'check' | 'migrate' | 'remove' | 'prune'

/** Stable error codes returned by the Host route. */
export type ArchiveErrorCode =
  | 'denied'
  | 'originDenied'
  | 'busy'
  | 'invalid'
  | 'changed'
  | 'corrupt'
  | 'mismatch'
  | 'inUse'
  | 'missing'
  | 'failed'
