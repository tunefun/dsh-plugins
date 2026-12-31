import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('.', import.meta.url))
const { name, exports } = JSON.parse(await readFile(new URL('package.json', import.meta.url), 'utf8'))

// Keep the caption stylesheet inside the lazy factory, not a second browser asset.
await build({
  absWorkingDir: root,
  entryPoints: ['src/client/index.ts'],
  outfile: exports['./client'],
  platform: 'browser',
  target: 'es2022',
  format: 'cjs',
  bundle: true,
  minify: true,
  charset: 'utf8',
  loader: { '.css': 'text' },
  banner: { js: `window.__ModuleLoader__.load({id:${JSON.stringify(name)},factory(require){const module={exports:{}};` },
  footer: { js: 'return module.exports;}});' },
})
