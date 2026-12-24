/**
 * Pack the installable plugin archive.
 *
 * The archive is a gzipped POSIX `tar` whose entries live under `package/`, the
 * layout `npm pack` produces, so pnpm and the plugin manager's tarball install
 * both accept it. Entries come from the manifest's `files` list plus
 * `package.json`. Build tooling, source, tests and devDependencies stay out of
 * the published archive; the runtime `tar` dependency stays in.
 *
 * The archive is reproducible: entries are sorted, ownership is normalized,
 * and every timestamp is zero, so packing the same build twice yields the same
 * bytes.
 */
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(fileURLToPath(import.meta.url))
const PREFIX = 'package/'
/** Fixed archive metadata, so the bytes depend on content only. */
const MTIME = 0
const MODE_FILE = 0o644

/** Every file below one directory, sorted. */
function walk(directory) {
  const found = []
  for (const name of readdirSync(directory).sort()) {
    const path = join(directory, name)
    if (statSync(path).isDirectory()) found.push(...walk(path))
    else found.push(path)
  }
  return found
}

/**
 * Expand one `files` entry: a path, a directory (recursively), or a
 * single-segment glob.
 */
function expand(entry) {
  const star = entry.indexOf('*')
  if (star === -1) {
    const absolute = join(root, entry)
    if (!existsSync(absolute)) throw new Error(`pack: files entry does not exist: ${entry}`)
    if (statSync(absolute).isDirectory()) {
      return walk(absolute).map(path => relative(root, path).split(sep).join('/'))
    }
    return [entry]
  }
  const directory = dirname(join(root, entry))
  if (!existsSync(directory)) return []
  const pattern = new RegExp(`^${entry.slice(star).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')}$`)
  return readdirSync(directory)
    .filter(name => pattern.test(join(relative(root, directory), name)))
    .map(name => join(relative(root, directory), name).split(sep).join('/'))
}

/** One tar header field: right-aligned octal with a trailing NUL. */
function octal(value, length) {
  const digits = value.toString(8)
  if (digits.length > length - 1) throw new Error(`pack: ${value} does not fit ${length} bytes of octal`)
  return digits.padStart(length - 1, '0') + '\0'
}

/** Serialize one regular file into a ustar header plus its padded content. */
function entry(name, bytes) {
  const path = PREFIX + name
  const slash = path.length > 100 ? path.lastIndexOf('/', 155) : -1
  const headerName = slash > 0 ? path.slice(slash + 1) : path
  const headerPrefix = slash > 0 ? path.slice(0, slash) : ''
  if (Buffer.byteLength(headerName) > 100 || Buffer.byteLength(headerPrefix) > 155) {
    throw new Error(`pack: path is too long for ustar: ${path}`)
  }
  const header = Buffer.alloc(512)
  header.write(headerName, 0, 100, 'utf8')
  header.write(octal(MODE_FILE, 8), 100, 8, 'ascii')
  header.write(octal(0, 8), 108, 8, 'ascii')
  header.write(octal(0, 8), 116, 8, 'ascii')
  header.write(octal(bytes.length, 12), 124, 12, 'ascii')
  header.write(octal(MTIME, 12), 136, 12, 'ascii')
  header.write('        ', 148, 8, 'ascii')
  header.write('0', 156, 1, 'ascii')
  header.write('ustar\0', 257, 6, 'ascii')
  header.write('00', 263, 2, 'ascii')
  header.write('root', 265, 32, 'ascii')
  header.write('root', 297, 32, 'ascii')
  header.write(octal(0, 8), 329, 8, 'ascii')
  header.write(octal(0, 8), 337, 8, 'ascii')
  if (headerPrefix !== '') header.write(headerPrefix, 345, 155, 'utf8')
  let sum = 0
  for (const byte of header) sum += byte
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii')
  const padding = Buffer.alloc((512 - (bytes.length % 512)) % 512)
  return Buffer.concat([header, bytes, padding])
}

const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const outputs = ['lib/index.js', 'lib/client.js']
for (const name of outputs) {
  if (!existsSync(join(root, name))) throw new Error('pack: run `pnpm run build` first')
}
const newestSource = Math.max(...walk(join(root, 'src')).map(path => statSync(path).mtimeMs))
for (const name of outputs) {
  if (statSync(join(root, name)).mtimeMs < newestSource) {
    throw new Error('pack: lib/ is older than src/ — run `pnpm run build` first')
  }
}

/**
 * The published manifest: build tooling is a development concern, and a
 * consumer's package manager must never try to materialize it. The built Host
 * and browser artifacts need no devDependencies, only the runtime tar module.
 */
const published = { ...manifest }
delete published.devDependencies
delete published.pnpm
delete published.scripts
const publishedJson = Buffer.from(`${JSON.stringify(published, null, 2)}\n`, 'utf8')

const files = [...new Set(['package.json', ...manifest.files.flatMap(expand)])]
  .filter(name => !name.startsWith('node_modules/') && !name.startsWith('dist/'))
  .sort()
for (const name of files) {
  if (!existsSync(join(root, name))) throw new Error(`pack: listed file is missing: ${name}`)
}

const contents = name => (name === 'package.json' ? publishedJson : readFileSync(join(root, name)))
const archive = Buffer.concat([
  ...files.map(name => entry(name, contents(name))),
  Buffer.alloc(1024),
])
const gz = gzipSync(archive, { level: 9 })

const outDir = join(root, 'dist')
mkdirSync(outDir, { recursive: true })
/** `<scope>-<name>-<version>.tgz`, the same shape `pnpm pack` produces. */
const archiveName = `${manifest.name.replace(/^@/, '').replace('/', '-')}-${manifest.version}.tgz`
const outFile = join(outDir, archiveName)
writeFileSync(outFile, gz)

console.log(`packed ${files.length} files -> ${relative(root, outFile)} (${gz.length} bytes)`)
console.log(`sha256 ${createHash('sha256').update(gz).digest('hex')}`)
for (const name of files) console.log(`  ${PREFIX}${name}`)
