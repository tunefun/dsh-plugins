/**
 * Build the Host half of the plugin from TypeScript.
 *
 * `lib/index.js` is one ESM module. Every runtime import of a DSH package is
 * kept external, so the Host resolves its own copy of `@deepseek-ai/cordis`
 * and the filesystem packages.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = dirname(fileURLToPath(import.meta.url))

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

const host = result.outputFiles[0].text
await mkdir(join(root, 'lib'), { recursive: true })
await writeFile(join(root, 'lib/index.js'), host, 'utf8')
console.log(`lib/index.js ${host.length} bytes`)
