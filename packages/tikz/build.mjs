/**
 * Build the artifacts the bundle ships from its TypeScript sources.
 *
 * - `lib/index.js` — the Host half, an ES module the Loader imports.
 * - `lib/tikz-worker.js` — the compile worker the Host starts next to `index.js`.
 * - `lib/client.js` — the browser half, wrapped in the `window.__ModuleLoader__.load({ id,
 *   factory })` form the shell's module loader registers: the bundle evaluates only its
 *   wrapper, and the factory body materializes on first use.
 *
 * `node-tikzjax` stays external in both Host artifacts so the profile's own install is used
 * instead of a second copy inside this bundle. Nothing but React is external in the browser
 * artifact, which the shell's platform seed answers.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = dirname(fileURLToPath(import.meta.url))
const PACKAGE = '@local/tikz-diagrams'

/** Runtime dependencies the profile resolves, never this bundle. */
const HOST_EXTERNAL = ['node-tikzjax']

/** Module-table requests answered by the shell's platform seed. */
const CLIENT_EXTERNAL = ['react', 'react/jsx-runtime']

/**
 * Wrap one CommonJS artifact in its module-loader registration.
 * @param body - the bundled body.
 * @param stylesheet - the CSS text the factory hands the module as `__TIKZ_CSS__`.
 * @returns the wrapper source.
 */
function wrap(body, stylesheet) {
  return `window.__ModuleLoader__.load({id:${JSON.stringify(PACKAGE)},factory:require=>{`
    + `var __TIKZ_CSS__=${JSON.stringify(stylesheet)};`
    + 'var module={exports:{}};var exports=module.exports;'
    + body
    + '\n;return module.exports;}});\n'
}

/**
 * Bundle one entry point.
 * @param entry - the source file, relative to the package root.
 * @param options - the esbuild options for this artifact.
 * @returns the emitted files, in memory.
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

const [hostFiles, workerFiles, clientFiles] = await Promise.all([
  bundle('src/index.ts', {
    format: 'esm',
    platform: 'node',
    target: ['node22'],
    external: HOST_EXTERNAL,
  }),
  bundle('src/tikz-worker.ts', {
    format: 'esm',
    platform: 'node',
    target: ['node22'],
    external: HOST_EXTERNAL,
  }),
  bundle('src/client/index.ts', {
    format: 'cjs',
    platform: 'browser',
    target: ['chrome120', 'edge120', 'firefox120', 'safari17'],
    // Identifiers stay readable: minified CSS-module names become single letters, and a\n    // plugin's stylesheet lands in the page next to every other plugin's.\n    minifySyntax: true,\n    minifyWhitespace: true,
    outdir: join(root, 'lib'),
    external: CLIENT_EXTERNAL,
    define: { 'process.env.NODE_ENV': '"production"' },
  }),
])
const host = hostFiles[0].text
const worker = workerFiles[0].text
const client = clientFiles.find(file => file.path.endsWith('.js')).text
const stylesheet = clientFiles.find(file => file.path.endsWith('.css')).text

await mkdir(join(root, 'lib'), { recursive: true })
await writeFile(join(root, 'lib/index.js'), host, 'utf8')
await writeFile(join(root, 'lib/tikz-worker.js'), worker, 'utf8')
await writeFile(join(root, 'lib/client.js'), wrap(client, stylesheet), 'utf8')
console.log(`lib/index.js ${host.length} bytes`)
console.log(`lib/tikz-worker.js ${worker.length} bytes`)
console.log(`lib/client.js ${client.length} bytes (+${stylesheet.length} inlined CSS)`)
