import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve, relative } from 'node:path'
import { gunzip } from 'node:zlib'
import { promisify } from 'node:util'
import type {
  ArchiveChecked,
  ArchiveListing,
  ArchiveMeta,
  ArchiveRow,
  ArchiveSaved,
  LocalSource,
  PruneResult,
} from './shared.ts'

const digest = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
const filename = /^[a-f0-9]{64}\.tgz$/
const fail = (code: string): never => { throw new Error(code) }
const extension = /\.(?:tgz|tar\.gz)$/i

/** Native error `code`, if the thrown value carries one. */
function errorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : undefined
}

/** Whether a basename can be stored as a plain archive filename on Windows and POSIX. */
function safeName(name: unknown): name is string {
  return typeof name === 'string' && extension.test(name) && !/^[a-f0-9]{64}\.tgz$/i.test(name) &&
    !/^[.\s-]|[<>:"/\\|?*#%\x00-\x1f\x7f]|^(con|prn|aux|nul|com\d|lpt\d)\./i.test(name) &&
    Buffer.byteLength(name) <= 230
}

async function atomicWrite(path: string, bytes: string | Uint8Array): Promise<void> {
  const temp = join(dirname(path), randomUUID() + '.tmp')
  try {
    await writeFile(temp, bytes, { flag: 'wx', mode: 0o600, flush: true })
    await rename(temp, path)
  } finally { await unlink(temp).catch(() => {}) }
}

type TarModule = typeof import('tar')
let tar: TarModule | undefined
/** tar is only needed to inspect an archive; load it on the first archive operation. */
const loadTar = async (): Promise<TarModule> => tar ??= await import('tar')

interface PackageManifest {
  dsh?: { bundle?: { patch?: unknown } }
  name?: unknown
  version?: unknown
}

/** Validate the gzip/tar envelope and read the bundle's identity. No artificial size caps. */
async function manifest(bytes: Buffer): Promise<ArchiveMeta> {
  try {
    const { entriesSync } = await loadTar()
    const raw = await promisify(gunzip)(bytes)
    let pkg: PackageManifest | undefined
    for (const entry of entriesSync(raw, { strict: true })) {
      const path = entry.path.replace(/^\.\//, '')
      if (!path.startsWith('package/') || /\\|(^|\/)\.\.(\/|$)/.test(path)) throw new Error('invalid')
      if (path !== 'package/package.json') continue
      if (pkg || entry.type !== 'File') throw new Error('invalid')
      const parsed: unknown = JSON.parse(entry.text())
      if (typeof parsed !== 'object' || parsed === null) throw new Error('invalid')
      pkg = parsed as PackageManifest
    }
    if (!pkg || !pkg.dsh?.bundle?.patch || typeof pkg.name !== 'string' || !/^(@[\w.-]+\/)?[\w.-]+$/.test(pkg.name) ||
        typeof pkg.version !== 'string' || !/^\d+\.\d+\.\d+[-+.\w]*$/.test(pkg.version)) throw new Error('invalid')
    return { name: pkg.name, version: pkg.version }
  } catch { throw new Error('invalid') }
}

async function read(path: string): Promise<Buffer> {
  const stat = await lstat(path)
  if (!stat.isFile()) fail('invalid')
  return readFile(path)
}

/** Profile-local archive store. The original downloaded file is never modified. */
export class Archive {
  readonly dir: string
  readonly index: string
  readonly profile: string

  constructor(profile: string) {
    this.profile = profile
    this.dir = join(profile, 'tunefun-local-installer', 'archives')
    this.index = join(profile, 'tunefun-local-installer', 'names.json')
  }

  /** Local `file:` dependencies currently declared by the profile. */
  async sources(): Promise<{ name: string; path: string }[]> {
    const pkg: unknown = JSON.parse(await readFile(join(this.profile, 'package.json'), 'utf8'))
    const dependencies = typeof pkg === 'object' && pkg !== null && 'dependencies' in pkg
      ? (pkg as { dependencies?: unknown }).dependencies : undefined
    if (typeof dependencies !== 'object' || dependencies === null) return []
    const rows: { name: string; path: string }[] = []
    for (const [name, spec] of Object.entries(dependencies)) {
      if (typeof spec !== 'string' || !/^file:.*\.(tgz|tar\.gz)$/i.test(spec)) continue
      rows.push({ name, path: resolve(this.profile, spec.slice(5)) })
    }
    return rows
  }

  // Keep stable content IDs for the API; pre-0.2 archives used the ID as the actual filename.
  async names(): Promise<Map<string, string>> {
    const raw = await readFile(this.index, 'utf8').catch((error: unknown) => {
      if (errorCode(error) === 'ENOENT') return '{}'
      throw error
    })
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) fail('corrupt')
    const names = new Map<string, string>()
    const used = new Set<string>()
    for (const [id, name] of Object.entries(parsed as Record<string, unknown>)) {
      if (!filename.test(id) || !safeName(name)) throw new Error('corrupt')
      if (used.has(name.toLowerCase())) throw new Error('corrupt')
      used.add(name.toLowerCase())
      names.set(id, name)
    }
    return names
  }

  /** Keep the original basename when safe; disambiguate content with a short hash on collisions. */
  async save(bytes: Buffer, expected?: string, original?: string): Promise<ArchiveSaved> {
    const meta = await manifest(bytes)
    if (expected && meta.name !== expected) fail('mismatch')
    const id = digest(bytes) + '.tgz'
    await mkdir(this.dir, { recursive: true, mode: 0o700 })
    const names = await this.names()
    const files = await readdir(this.dir)
    const refs = (await this.sources()).map(row => relative(this.dir, row.path))
    let file = names.get(id)
    if (!file && (files.includes(id) || refs.includes(id))) file = id
    if (file && files.includes(file)) {
      let existing: Buffer | undefined
      try { existing = await read(join(this.dir, file)) }
      catch (error) { if (errorCode(error) !== 'ENOENT') throw error }
      if (existing?.equals(bytes)) return { ...meta, id, file }
    }
    if (!file) {
      const fallback = `${meta.name.replace(/^@/, '').replace('/', '-')}-${meta.version}.tgz`
      const base = safeName(original) ? original : fallback
      if (!safeName(base)) fail('invalid')
      const taken = new Set([...files, ...refs, ...names.values()].map(s => s.toLowerCase()))
      file = base
      for (let i = 1; taken.has(file.toLowerCase()); i++) {
        file = base.replace(extension, `-${id.slice(0, 8)}${i > 1 ? '-' + i : ''}$&`)
      }
      if (!safeName(file)) fail('invalid')
      names.set(id, file)
      // Reserve the name first: an interrupted write is recoverable by selecting the same bytes.
      await atomicWrite(this.index, JSON.stringify(Object.fromEntries(names), null, 2))
    }
    await atomicWrite(join(this.dir, file), bytes)
    return { ...meta, id, file }
  }

  /** Copy a profile's existing local dependency into the archive directory. */
  async migrate(name: string): Promise<ArchiveSaved> {
    const source = (await this.sources()).find(row => row.name === name)
    if (!source) throw new Error('changed')
    return this.save(await read(source.path), name, basename(source.path))
  }

  /** Verify the content hash before returning this copy as an install target. */
  async check(id: string, names?: Map<string, string>): Promise<ArchiveChecked> {
    if (typeof id !== 'string' || !filename.test(id)) fail('invalid')
    const file = (names ?? await this.names()).get(id) ?? id
    const path = join(this.dir, file)
    const bytes = await read(path)
    if (digest(bytes) + '.tgz' !== id) fail('corrupt')
    return { ...await manifest(bytes), id, path, file }
  }

  /** List archives and any profile dependencies still pointing outside the archive store. */
  async list(): Promise<ArchiveListing> {
    const sources = await this.sources()
    const names = await this.names()
    const files = await readdir(this.dir).catch((error: unknown) => {
      if (errorCode(error) === 'ENOENT') return []
      throw error
    })
    const ids = new Set([...names.keys(), ...files.filter(file => filename.test(file))])
    const local: LocalSource[] = []
    const archives: ArchiveRow[] = []
    const refs = new Map<string, string>()
    for (const row of sources) {
      const file = relative(this.dir, row.path)
      const id = filename.test(file) ? file : [...names].find(([, f]) => !relative(join(this.dir, f), row.path))?.[0]
      if (id) {
        ids.add(id)
        refs.set(id, row.name)
      } else {
        try { await lstat(row.path); local.push(row) }
        catch { local.push({ ...row, error: 'missing' }) }
      }
    }
    for (const id of ids) {
      const ref = refs.get(id)
      try {
        const row = await this.check(id, names)
        if (ref && row.name !== ref) fail('mismatch')
        archives.push({ ...row, active: !!ref })
      } catch (error) {
        const file = names.get(id) ?? id
        archives.push({ id, file, name: ref || file, active: !!ref, error: errorCode(error) === 'ENOENT' ? 'missing' : 'corrupt' })
      }
    }
    return { dir: this.dir, local, archives }
  }

  /** Delete one archive unless a profile dependency still refers to its exact path. */
  async remove(id: string): Promise<{ id: string }> {
    if (typeof id !== 'string' || !filename.test(id)) fail('invalid')
    const names = await this.names()
    const path = join(this.dir, names.get(id) ?? id)
    if ((await this.sources()).some(row => !relative(path, row.path))) fail('inUse')
    await unlink(path).catch((error: unknown) => { if (errorCode(error) !== 'ENOENT') throw error })
    if (names.delete(id)) await atomicWrite(this.index, JSON.stringify(Object.fromEntries(names), null, 2))
    return { id }
  }

  /**
   * After a verified install makes this archive active, remove other
   * unreferenced copies of the same package. The active target and every copy
   * still referenced by a profile dependency are kept.
   */
  async prune(id: string): Promise<PruneResult> {
    const target = await this.check(id)
    const active = (await this.sources()).some(row => relative(target.path, row.path) === '')
    if (!active) return { removed: [], failed: [] }
    const listing = await this.list()
    const superseded = listing.archives.filter(row =>
      row.id !== target.id && row.name === target.name && !row.active && !row.error)
    const removed: string[] = []
    const failed: string[] = []
    for (const row of superseded) {
      try {
        await this.remove(row.id)
        removed.push(row.id)
      } catch { failed.push(row.id) }
    }
    return { removed, failed }
  }
}
