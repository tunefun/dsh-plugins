/**
 * Build the Host and browser artifacts from TypeScript sources:
 *
 * - `lib/index.js` — an ES module the Host Loader imports.
 * - `lib/client.js` — the browser bundle wrapped in the shell's
 *   `window.__ModuleLoader__.load({ id, factory })` form, with the panel's
 *   stylesheet inlined as `__PROVIDER_METADATA_CSS__`.
 *
 * Only React is external in the browser artifact; the shell's platform seed
 * answers that request.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = dirname(fileURLToPath(import.meta.url))
const PACKAGE = '@tunefun/dsh-custom-model-metadata-enrich'
const CLIENT_EXTERNAL = ['react', 'react/jsx-runtime']

/**
 * Wrap a CommonJS browser bundle in the lazy module-loader registration.
 * @param body - the bundled JavaScript body.
 * @param stylesheet - compiled CSS text inlined for the factory body.
 * @returns the loader registration source.
 */
function wrap(body, stylesheet) {
  return `window.__ModuleLoader__.load({id:${JSON.stringify(PACKAGE)},factory:require=>{`
    + `var __PROVIDER_METADATA_CSS__=${JSON.stringify(stylesheet)};`
    + 'var module={exports:{}};var exports=module.exports;'
    + body
    + '\n;return module.exports;}});\n'
}

/**
 * Bundle one entry point in memory.
 * @param entry - source path relative to this package.
 * @param options - esbuild options for the artifact.
 * @returns output files.
 */
async function bundle(entry, options) {
  const result = await build({
    entryPoints: [join(root, entry)],
    absWorkingDir: root,
    bundle: true,
    write: false,
    logLevel: 'warning',
    legalComments: 'none',
    charset: 'utf8',
    sourcemap: false,
    ...options,
  })
  return result.outputFiles
}

const [hostFiles, clientFiles] = await Promise.all([
  bundle('src/index.ts', {
    format: 'esm',
    platform: 'node',
    target: ['node22'],
  }),
  bundle('src/client/index.tsx', {
    format: 'cjs',
    platform: 'browser',
    target: ['chrome120', 'edge120', 'firefox120', 'safari17'],
    outdir: join(root, 'lib'),
    external: CLIENT_EXTERNAL,
    jsx: 'automatic',
    minifySyntax: true,
    minifyWhitespace: true,
    define: { 'process.env.NODE_ENV': '"production"' },
  }),
])

const host = hostFiles[0].text
const client = clientFiles.find(file => file.path.endsWith('.js'))?.text
const stylesheet = clientFiles.find(file => file.path.endsWith('.css'))?.text
if (client === undefined || stylesheet === undefined) {
  throw new Error('build: the client bundle did not emit both JavaScript and CSS')
}

await mkdir(join(root, 'lib'), { recursive: true })
await writeFile(join(root, 'lib/index.js'), host, 'utf8')
await writeFile(join(root, 'lib/client.js'), wrap(client, stylesheet), 'utf8')
console.log(`lib/index.js ${host.length} bytes`)
console.log(`lib/client.js ${client.length} bytes (+${stylesheet.length} inlined CSS)`)
