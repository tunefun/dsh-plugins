/**
 * Build both halves of the plugin from TypeScript.
 *
 * - `lib/index.js` — the Host ESM module. Every runtime import of a DSH
 *   package is kept external, so the Host resolves its own copy.
 * - `lib/client.js` — one lazy `window.__ModuleLoader__.load({ id, factory })`
 *   browser bundle. The Client half has no external runtime imports.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = dirname(fileURLToPath(import.meta.url))
const PACKAGE = '@tunefun/dsh-path-enhancements'

async function buildHost() {
  const result = await build({
    entryPoints: [join(root, 'src/index.ts')],
    absWorkingDir: root,
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    logLevel: 'warning',
    legalComments: 'none',
    charset: 'utf8',
    packages: 'external',
  })
  return result.outputFiles[0].text
}

async function buildClient() {
  const result = await build({
    entryPoints: [join(root, 'src/client/index.ts')],
    absWorkingDir: root,
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'browser',
    target: ['chrome120', 'edge120', 'firefox120', 'safari17'],
    logLevel: 'warning',
    legalComments: 'none',
    charset: 'utf8',
    minify: true,
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  const body = result.outputFiles[0].text
  return `window.__ModuleLoader__.load({id:${JSON.stringify(PACKAGE)},factory:require=>{`
    + `var module={exports:{}};var exports=module.exports;${body}`
    + '\n;return module.exports;}});\n'
}

const [host, client] = await Promise.all([buildHost(), buildClient()])
await mkdir(join(root, 'lib'), { recursive: true })
await writeFile(join(root, 'lib/index.js'), host, 'utf8')
await writeFile(join(root, 'lib/client.js'), client, 'utf8')
console.log(`lib/index.js ${host.length} bytes; lib/client.js ${client.length} bytes`)
