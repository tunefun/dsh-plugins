/**
 * Build the two browser artifacts the Client module system serves:
 *
 * - `lib/client.js` — the plugin entry, small enough to evaluate at boot.
 * - `lib/client.mermaid.js` — the lazy chunk carrying Mermaid itself, fetched
 *   through `require.async('./client.mermaid.js')` on the first diagram.
 *
 * Each artifact is wrapped in the `window.__ModuleLoader__.load({ id, factory })`
 * form the shell's module loader registers: the bundle runs only its wrapper,
 * and the factory body materializes on first use.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = dirname(fileURLToPath(import.meta.url))
const PACKAGE = '@local/dsh-mermaid'
const CHUNK = 'client.mermaid.js'

/** Module-table requests answered by the shell's platform seed. */
const EXTERNAL = ['react', 'react/jsx-runtime']

/** Wrap one CommonJS artifact in its module-loader registration. */
function wrap(body, { chunk } = {}) {
  const chunkField = chunk === undefined ? '' : `,chunk:${JSON.stringify(chunk)}`
  return `window.__ModuleLoader__.load({id:${JSON.stringify(PACKAGE)}${chunkField},factory:require=>{`
    + 'var module={exports:{}};var exports=module.exports;'
    + body
    + '\n;return module.exports;}});\n'
}

/** Bundle one entry to a CommonJS body string. */
async function bundle(entry, options) {
  const result = await build({
    entryPoints: [join(root, entry)],
    absWorkingDir: root,
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'browser',
    target: ['chrome120', 'edge120', 'firefox120', 'safari17'],
    logLevel: 'warning',
    legalComments: 'none',
    charset: 'utf8',
    external: EXTERNAL,
    define: { 'process.env.NODE_ENV': '"production"' },
    ...options,
  })
  return result.outputFiles[0].text
}

const [entry, chunk] = await Promise.all([
  bundle('src/client/index.cjs', { minify: true }),
  bundle('src/client/mermaid.cjs', { minify: true }),
])

await mkdir(join(root, 'lib'), { recursive: true })
await writeFile(join(root, 'lib/client.js'), wrap(entry), 'utf8')
await writeFile(join(root, 'lib', CHUNK), wrap(chunk, { chunk: CHUNK }), 'utf8')
console.log(`lib/client.js ${entry.length} bytes, lib/${CHUNK} ${chunk.length} bytes`)
