/**
 * Build both halves of the plugin from TypeScript:
 *
 * - `lib/index.js` — the Host module. ESM output for Node; every runtime
 *   import of a DSH package is kept external (the Host resolves its own copy).
 *   Only type-only imports exist from `@deepseek-ai/*`, so the output contains
 *   no such imports.
 * - `lib/client.js` — the browser artifact DSH serves for `dsh.client`: one
 *   lazy `window.__ModuleLoader__.load({ id, factory })` file. React and the
 *   JSX runtime come from the page's shared module table (the explicit
 *   externals); the plain stylesheet is installed once with the same
 *   `data-plugin-css` ownership marker the shipped Client bundles use, so the
 *   loader removes it when this bundle unloads.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = dirname(fileURLToPath(import.meta.url))
const PACKAGE = '@tunefun/dsh-chatgpt-login'
const STYLE_ID = `${PACKAGE}/index.css`

/** Bundle the Host half: TypeScript in, one ESM module out. */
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

/** Bundle the browser half into the module-loader artifact. */
async function buildClient() {
  const result = await build({
    entryPoints: [join(root, 'src/client/index.tsx')],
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
    external: ['react', 'react/jsx-runtime'],
    define: { 'process.env.NODE_ENV': '"production"' },
    jsx: 'automatic',
  })

  const body = result.outputFiles[0].text
  const css = (await readFile(join(root, 'src/client/index.css'), 'utf8')).trim()

  const styleInstall = [
    'if(typeof document!=="undefined"&&document.querySelector("style[data-plugin-css="+JSON.stringify(',
    JSON.stringify(STYLE_ID),
    ')+"]")===null){',
    'var __dshStyleTag=document.createElement("style");',
    '__dshStyleTag.setAttribute("data-plugin",',
    JSON.stringify(PACKAGE),
    ');',
    '__dshStyleTag.setAttribute("data-plugin-css",',
    JSON.stringify(STYLE_ID),
    ');',
    '__dshStyleTag.textContent=',
    JSON.stringify(css),
    ';',
    'document.head.appendChild(__dshStyleTag);}',
  ].join('')

  return `window.__ModuleLoader__.load({id:${JSON.stringify(PACKAGE)},factory:require=>{`
    + styleInstall
    + 'var module={exports:{}};var exports=module.exports;'
    + body
    + '\n;return module.exports;}});\n'
}

const [host, client] = await Promise.all([buildHost(), buildClient()])

await mkdir(join(root, 'lib'), { recursive: true })
await writeFile(join(root, 'lib/index.js'), host, 'utf8')
await writeFile(join(root, 'lib/client.js'), client, 'utf8')
console.log(`lib/index.js ${host.length} bytes; lib/client.js ${client.length} bytes`)
