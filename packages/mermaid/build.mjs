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
 *
 * Styles follow the built-in client packages: every `*.module.css` is compiled by
 * lightningcss into hashed class names (`[hash]_[local]`) plus minified text, and
 * the factory body installs that text once as a `<style data-plugin-css=…>` tag.
 * The loader claims the tag for this package at materialization and removes it
 * when the entry unloads, so the plugin never writes styles from `apply`.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { transform } from 'lightningcss'

const root = dirname(fileURLToPath(import.meta.url))
const PACKAGE = '@tunefun/dsh-mermaid'
const CHUNK = 'client.mermaid.js'

/** Module-table requests answered by the shell's platform seed. */
const EXTERNAL = ['react', 'react/jsx-runtime']

/** Stylesheet imports this build owns; anything else `.css` stays esbuild's problem. */
const STYLE_MODULE = /\.module\.css$/

/**
 * The style tag id the built-in packages use: the package name plus the sheet's
 * file name. It is the loader's ownership key and the idempotency guard.
 * @param file - absolute stylesheet path.
 * @returns the tag id.
 */
function styleTagId(file) {
  return `${PACKAGE}/${basename(file)}`
}

/**
 * Compile `.module.css` imports into a class map and collect the text to install.
 * @param styles - collector receiving each compiled sheet, in import order.
 * @returns the esbuild plugin.
 */
function cssModules(styles) {
  return {
    name: 'dsh-css-modules',
    setup(context) {
      context.onResolve({ filter: STYLE_MODULE }, args => ({
        path: join(args.resolveDir, args.path),
        namespace: 'dsh-css',
      }))
      context.onLoad({ filter: /.*/, namespace: 'dsh-css' }, async (args) => {
        const result = transform({
          filename: args.path,
          code: await readFile(args.path),
          minify: true,
          // The built-in preset's pattern, so hashing matches their artifacts.
          cssModules: { pattern: '[hash]_[local]' },
        })
        // lightningcss returns `exports` from a Rust hash map, so its key order
        // changes between runs (and so would the serialized module below). Sort
        // the locals into a canonical order before the map is stringified.
        const map = Object.fromEntries(
          Object.entries(result.exports ?? {})
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([local, exported]) => [local, exported.name]),
        )
        styles.push({ id: styleTagId(args.path), text: result.code.toString(), map })
        return { contents: `export default ${JSON.stringify(map)}`, loader: 'js' }
      })
    },
  }
}

/**
 * One idempotent style install: the same shape a built-in bundle emits, so the
 * loader claims the tag for this package and removes it on unload.
 *
 * The guard calls `JSON.stringify` at runtime, exactly as the preset does: the
 * quoted form it returns is what makes `[data-plugin-css=…]` a valid selector.
 * Folding it at build time would embed the value without quotes and the selector
 * would throw.
 * @param style - the compiled sheet.
 * @param index - position, giving each install its own locals.
 * @returns the install source, evaluated as the factory body starts.
 */
function styleInstall(style, index) {
  const tag = `__dshStyleTag${index}`
  const id = JSON.stringify(style.id)
  return `if(typeof document!=="undefined"&&document.querySelector("style[data-plugin-css="+JSON.stringify(${id})+"]")===null){`
    + `var ${tag}=document.createElement("style");`
    + `${tag}.setAttribute("data-plugin",${JSON.stringify(PACKAGE)});`
    + `${tag}.setAttribute("data-plugin-css",${id});`
    + `${tag}.textContent=${JSON.stringify(style.text)};`
    + `document.head.appendChild(${tag});}`
}

/** Wrap one CommonJS artifact in its module-loader registration. */
function wrap(body, { chunk, styles = [] } = {}) {
  const chunkField = chunk === undefined ? '' : `,chunk:${JSON.stringify(chunk)}`
  const install = styles.map(styleInstall).join('')
  return `window.__ModuleLoader__.load({id:${JSON.stringify(PACKAGE)}${chunkField},factory:require=>{`
    + 'var module={exports:{}};var exports=module.exports;'
    + install
    + body
    + '\n;return module.exports;}});\n'
}

/**
 * Bundle one entry to a CommonJS body string plus the stylesheets it imports.
 * @param entry - source entry, relative to the package root.
 * @param options - esbuild overrides.
 * @returns the body and the compiled stylesheets in import order.
 */
async function bundle(entry, options) {
  const styles = []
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
    plugins: [cssModules(styles)],
    ...options,
  })
  return { body: result.outputFiles[0].text, styles }
}

/**
 * Check every `styles.<name>` the entry reads against the compiled class maps,
 * which is what a CSS-module typing would catch elsewhere: a typo would
 * otherwise pass `undefined` as a class name and silently drop the styling.
 * @param entry - entry path relative to the package root.
 * @param styles - compiled sheets with their class maps.
 */
async function checkClassNames(entry, styles) {
  const source = await readFile(join(root, entry), 'utf8')
  const available = Object.assign({}, ...styles.map(style => style.map))
  const missing = [...new Set([...source.matchAll(/styles\.([A-Za-z_$][\w$]*)/gu)].map(match => match[1]))]
    .filter(name => !(name in available))
  if (missing.length > 0) {
    throw new Error(`build: ${entry} reads class names its stylesheet does not define: ${missing.join(', ')}`)
  }
}

const [entry, chunk] = await Promise.all([
  bundle('src/client/index.ts', { minify: true }),
  bundle('src/client/mermaid.ts', { minify: true }),
])
if (chunk.styles.length > 0) throw new Error('build: the lazy chunk must not import stylesheets')
await checkClassNames('src/client/index.ts', entry.styles)

await mkdir(join(root, 'lib'), { recursive: true })
await writeFile(join(root, 'lib/client.js'), wrap(entry.body, { styles: entry.styles }), 'utf8')
await writeFile(join(root, 'lib', CHUNK), wrap(chunk.body, { chunk: CHUNK }), 'utf8')
console.log(
  `lib/client.js ${entry.body.length} bytes (${entry.styles.length} stylesheet), `
  + `lib/${CHUNK} ${chunk.body.length} bytes`,
)
