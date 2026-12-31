import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('.', import.meta.url))
const { name } = JSON.parse(await readFile(new URL('package.json', import.meta.url), 'utf8'))

// DSH supplies React and evaluates the client only when the factory is requested.
await build({
  absWorkingDir: root,
  entryPoints: ['src/client/index.ts'],
  outfile: 'lib/client.js',
  platform: 'browser',
  target: 'es2022',
  format: 'cjs',
  bundle: true,
  minify: true,
  charset: 'utf8',
  external: ['react', 'react-dom'],
  banner: {
    js: `window.__ModuleLoader__.load({id:${JSON.stringify(name)},factory(require){const module={exports:{}};`,
  },
  footer: { js: 'return module.exports;}});' },
})
