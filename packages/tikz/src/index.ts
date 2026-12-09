/**
 * Host half of the TikZ bundle: compiles ```tikz fences to SVG on a same-origin route.
 *
 * The browser never runs TeX. The Client fence layer asks this route for the SVG of one
 * fence's source, and the route compiles it with an embedded WebAssembly TeX engine
 * (TikZJax through `node-tikzjax`), so no local LaTeX installation is required.
 *
 * Every compilation runs in `tikz-worker.js`, never on this thread: a failed TeX run can
 * leave a `setTimeout` continuation writing into memory the engine already dropped, which
 * throws inside a timer and would end the Host process. The worker confines that, and each
 * failure discards the worker so no damaged engine instance serves the next diagram.
 *
 * Routes, all below `/dsh-tikz/`:
 * - `status` — JSON facts the Client and a human can check without compiling anything.
 * - `render/<base64url source>` — the diagram as SVG, or a JSON `error` with status 422.
 * - `fonts.css` and `fonts/bakoma/ttf/<face>.ttf` — Computer Modern faces the SVG
 *   references by family name, served from the engine package instead of a CDN.
 */
import { createRequire } from 'node:module'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { statSync } from 'node:fs'
import { delimiter as pathDelimiter, dirname, join } from 'node:path'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { spawn } from 'node:child_process'
import { Worker } from 'node:worker_threads'
import type { IncomingMessage, ServerResponse } from 'node:http'
import z from '@deepseek-ai/schemastery'

const require = createRequire(import.meta.url)

/**
 * Same-origin prefix that owns every route this bundle serves. The route table matches a
 * prefix as `pathname === prefix || pathname.startsWith(prefix + '/')`, so it carries no
 * trailing slash; {@link ROUTE_PREFIX} is the URL form the browser requests.
 */
const ROUTE = '/dsh-tikz'

/** URL form of {@link ROUTE}: every route path starts with this text. */
const ROUTE_PREFIX = `${ROUTE}/`

/**
 * Route of the configuration endpoint the Plugins page reads and writes. It is a `handler`
 * route, not a `resource` one, because a save is a POST.
 */
const CONFIG_ROUTE = '/dsh-tikz-config'

/** Immutable enough: the URL is content-addressed, the settings are not. */
const CACHE_CONTROL = 'private, max-age=3600'

/**
 * TikZ libraries the embedded TeX format ships. Loading an absent library fails every
 * diagram, so this list is limited to libraries that were verified present;
 * `pgfplots`, `pgfcalendar`, and `circuitikz` are absent.
 */
const DEFAULT_LIBRARIES = [
  'arrows.meta',
  'calc',
  'positioning',
  'shapes.geometric',
  'shapes.misc',
  'decorations.pathreplacing',
  'decorations.pathmorphing',
  'decorations.markings',
  'patterns',
  'plotmarks',
  'chains',
  'matrix',
  'fit',
  'backgrounds',
  'intersections',
  'quotes',
  'angles',
  'automata',
  'trees',
  'mindmap',
].join(',')

/** Font file name inside the engine package's `css/bakoma/ttf` directory. */
const FONT_PATH = /^bakoma\/ttf\/[A-Za-z0-9._-]+\.ttf$/
/**
 * The slice of the Host Cordis context this plugin uses. The real services are typed by
 * their own packages; the Host half only needs these members, so stating them here keeps it
 * readable without depending on every first-party type.
 */
interface HostContext {
  /** The Loader row this plugin was started as. */
  readonly fiber?: { readonly entry?: { readonly id?: string; readonly options?: { readonly id?: string } } }
  /** Register one owned resource and its disposer. */
  effect(body: () => (() => void) | undefined, label: string): void
  /** Read an optional service by name. */
  get(name: string): unknown
  /** Run a callback once every named service is available. */
  inject(deps: readonly string[], callback: (ctx: HostChildContext) => void): void
}

/** Services a scoped child context of {@link HostContext} exposes to this plugin. */
interface HostChildContext extends HostContext {
  readonly systemPrompt: {
    section(input: { name: string; order: number; text: string }): () => void
  }
  readonly webServer: {
    register(route: {
      kind: 'exact' | 'prefix'
      path: string
      resource?: (request: Request) => Response | Promise<Response>
      handler?: (request: IncomingMessage, response: ServerResponse) => void | Promise<void>
    }): () => void
  }
}

/** The profile's config editor, read through {@link HostContext.get}. */
interface ConfigEditor {
  edit(entry: unknown, change: (current: Record<string, unknown> | undefined) => Record<string, unknown>): Promise<void>
}

/**
 * Packages every diagram gets before `\begin{document}`.
 *
 * The embedded format ships amsmath and amssymb but loads neither, so `\tfrac`, `\dfrac`,
 * `\text`, and `\mathbb` would otherwise report "Undefined control sequence".
 */
const DEFAULT_PREAMBLE = '\\usepackage{amsmath}\n\\usepackage{amssymb}'

/** CJK setup for the optional local XeLaTeX backend; `ctex` picks the platform font set. */
const DEFAULT_CJK_PREAMBLE = '\\usepackage[UTF8]{ctex}'

/** Engines this plugin can drive, as accepted by the `engine` config field. */
const ENGINES = new Set(['auto', 'wasm', 'xelatex'])

/** How long an unavailable local toolchain is trusted before the next probe. */
const PROBE_TTL_MS = 30_000

/**
 * Model-facing note that makes the fence usable: nothing else tells the agent that a
 * `tikz` fence is drawn as a diagram, so a diagram request would produce plain code.
 */
const PROMPT_TEXT = [
  'A ```tikz code fence is rendered as an SVG drawing in Chat, so use one when a diagram',
  'explains better than prose. Write TikZ code inside the fence (a `tikzpicture`',
  'environment is enough, no LaTeX preamble needed); the harness compiles it locally with an',
  'embedded TeX engine. Keep fence text ASCII unless the user asks for another script: the',
  'embedded engine has no CJK fonts, so non-ASCII labels render only when the machine also',
  'has a local TeX distribution. The pgfplots, pgfcalendar, and circuitikz packages are',
  'unavailable on the embedded engine, while amsmath and amssymb are preloaded. Use one',
  'diagram per fence, and keep tables and ordinary code in their own fences.',
  'A ```latex fence typesets a whole page instead: use one for a short document, a proof,',
  'or a table that TikZ would only make harder, but remember that it needs the same local',
  'TeX distribution as CJK labels.',
].join(' ')

/**
 * Fields the patch row accepts under `config`. Schemastery also supplies the Standard
 * Schema the Loader validates with, so `apply` always receives every field resolved.
 */
export const Config = z.object({
  tikzLibraries: z.string().default(DEFAULT_LIBRARIES),
  addToPreamble: z.string().default(DEFAULT_PREAMBLE),
  maxSourceBytes: z.natural().min(1).default(24000),
  cacheEntries: z.natural().min(1).default(200),
  timeoutMs: z.natural().min(1).default(20000),
  engine: z.union([...ENGINES]).default('auto'),
  texBinDir: z.string().default(''),
  cjkPreamble: z.string().default(DEFAULT_CJK_PREAMBLE),
  localPackages: z.string().default(''),
})

/** The configuration after schemastery fills every default. */
export interface Settings {
  tikzLibraries: string
  addToPreamble: string
  maxSourceBytes: number
  cacheEntries: number
  timeoutMs: number
  engine: 'auto' | 'wasm' | 'xelatex'
  texBinDir: string
  cjkPreamble: string
  localPackages: string
}


/** Compiled diagrams by content key, in insertion order for eviction. */
const cache = new Map()
/** In-flight compilations by content key, so identical fences compile once. */
const inflight = new Map()
/** Compilation jobs awaiting one worker reply, by job id. */
const jobs = new Map()
/** The compile worker, replaced whenever a run fails or times out. */
let worker
/** Next compilation job id. */
let jobId = 0
/** Serial tail: one diagram compiles at a time, so one worker serves one job. */
let tail = Promise.resolve()
/** Last local-toolchain probe: its time and result, re-probed while unavailable. */
let localBinaries

/**
 * Report the facts a fence or a human needs without compiling a diagram.
 * @param settings - the resolved plugin configuration.
 * @returns the status response.
 */
async function status(settings) {
  let installed = true
  try {
    engineDirectory()
  } catch {
    installed = false
  }
  return json(200, {
    plugin: 'tikz-diagrams',
    route: ROUTE_PREFIX,
    engine: installed ? 'tikzjax-wasm' : 'missing',
    configured: settings.engine,
    local: describeLocal(settings),
    worker: worker !== undefined,
    cached: cache.size,
  })
}

/**
 * Describe the optional local toolchain for the status endpoint.
 * @param settings - the resolved plugin configuration.
 * @returns the resolved paths, or null when the machine has no usable toolchain.
 */
function describeLocal(settings) {
  const toolchain = localToolchain(settings)
  if (toolchain === undefined) return null
  return { xelatex: toolchain.xelatex, dvisvgm: toolchain.dvisvgm }
}

/**
 * Serve one request below {@link ROUTE_PREFIX}.
 * @param request - the browser request.
 * @param settings - the resolved plugin configuration.
 * @returns the response for this path.
 */
async function serve(request, settings) {
  const pathname = new URL(request.url).pathname
  const path = pathname === ROUTE ? '' : pathname.slice(ROUTE_PREFIX.length)
  if (path === 'status') return await status(settings)
  if (path.startsWith('render/')) return await render(path.slice('render/'.length), settings)
  if (path.startsWith('page/')) return await renderPage(path.slice('page/'.length), settings)
  if (path === 'fonts.css') return await fontStylesheet()
  if (path.startsWith('fonts/')) return await fontFile(path.slice('fonts/'.length))
  return json(404, { error: 'unknown route' })
}

/**
 * Compile one fence and answer with its SVG.
 * @param encoded - the base64url-encoded fence source.
 * @param settings - the resolved plugin configuration.
 * @returns the SVG, or a JSON error with the TeX diagnosis.
 */
async function render(encoded, settings) {
  const source = decode(encoded)
  if (source === undefined) return json(400, { error: 'the diagram source is not valid base64url text' })
  if (source.trim().length === 0) return json(400, { error: 'the diagram source is empty' })
  const size = Buffer.byteLength(source, 'utf8')
  if (size > settings.maxSourceBytes) {
    return json(413, { error: `the diagram source is ${size} bytes, above the ${settings.maxSourceBytes}-byte limit` })
  }
  const engine = engineFor(source, settings)
  if (engine === undefined) {
    return json(503, {
      error: 'engine is set to xelatex but no local xelatex and dvisvgm were found (set texBinDir or install a TeX distribution)',
    })
  }
  if (engine === 'wasm') {
    const foreign = foreignCharacters(source)
    if (foreign.length > 0) {
      return json(422, {
        error: `the embedded TeX engine has no fonts for these characters: ${foreign.slice(0, 8).join(' ')} — install a local TeX distribution to typeset them, or keep diagram labels ASCII`,
      })
    }
  }
  const key = createHash('sha1')
    .update(`${settings.engine}\u0000${localToolchain(settings) === undefined ? 'wasm' : 'local'}\u0000${settings.tikzLibraries}\u0000${settings.addToPreamble}\u0000${settings.cjkPreamble}\u0000${source}`)
    .digest('hex')
  const cached = cache.get(key)
  if (cached !== undefined) return pagesResponse(cached)
  const running = inflight.get(key)
  if (running !== undefined) {
    try {
      return pagesResponse(JSON.stringify({ pages: await running }))
    } catch (error) {
      return json(422, { error: messageOf(error) })
    }
  }
  // `compile` already serializes on one worker; a second queue here would wait on itself.
  const job = (async () => {
    let built
    if (engine === 'xelatex') {
      built = themeNeutral(await compileLocal(source, settings, key.slice(0, 8)))
    } else {
      try {
        built = await compile(source, settings)
      } catch (error) {
        // A diagram the embedded engine cannot typeset, such as one needing pgfplots, goes
        // to the local toolchain when the machine has one, so no configuration is required.
        if (settings.engine !== 'auto' || localToolchain(settings) === undefined || !capabilityFailure(error)) throw error
        built = themeNeutral(await compileLocal(source, settings, key.slice(0, 8)))
      }
    }
    remember(key, built, settings.cacheEntries)
    return built
  })()
  inflight.set(key, job)
  try {
    return svg(await job)
  } catch (error) {
    return json(422, { error: messageOf(error) })
  } finally {
    inflight.delete(key)
  }
}

/**
 * Serialize one engine run behind the previous one.
 * @param job - the compilation to run alone.
 * @returns the job's result.
 */
function enqueue(job) {
  const run = tail.then(job, job)
  tail = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

/**
 * Remember one compiled diagram, evicting the oldest entry when the cache is full.
 * @param key - the content key.
 * @param svg - the compiled SVG.
 * @param limit - the configured entry count.
 */
function remember(key, svg, limit) {
  cache.set(key, svg)
  while (cache.size > limit) {
    const oldest = cache.keys().next()
    if (oldest.done === true) break
    cache.delete(oldest.value)
  }
}

/**
 * Compile TeX source to a theme-aware SVG in the compile worker.
 * @param source - the fence source.
 * @param settings - the resolved plugin configuration.
 * @returns the SVG markup.
 */
async function compile(source, settings) {
  const built = await enqueue(() => runJob(
    { document: documentOf(source), options: { tikzLibraries: settings.tikzLibraries, addToPreamble: settings.addToPreamble } },
    settings.timeoutMs,
  ))
  return themeNeutral(built)
}

/**
 * Send one document to the worker and settle with its SVG or a diagnosis.
 * @param request - the document and the preamble options.
 * @param timeoutMs - how long one run may take before the worker is discarded.
 * @returns the SVG markup.
 */
function runJob(request, timeoutMs) {
  const id = (jobId += 1)
  return new Promise((resolve, reject) => {
    let done = false
    let timer
    const finish = (failure?: Error, value?: string) => {
      if (done) return
      done = true
      clearTimeout(timer)
      jobs.delete(id)
      // An idle worker must not hold the Host process open.
      if (jobs.size === 0 && worker !== undefined) worker.unref()
      if (failure === undefined) resolve(value)
      else reject(failure)
    }
    let compiled
    try {
      compiled = ensureWorker()
    } catch (error) {
      reject(new Error(`the TikZ compile worker could not start: ${messageOf(error)}`))
      return
    }
    compiled.ref()
    timer = setTimeout(() => {
      finish(new Error(`the diagram took longer than ${timeoutMs}ms to compile`))
      dropWorker()
    }, timeoutMs)
    jobs.set(id, { finish })
    compiled.postMessage({ id, document: request.document, options: request.options })
  })
}

/**
 * Start the compile worker when none is running.
 * @returns the live worker.
 */
function ensureWorker() {
  if (worker !== undefined) return worker
  const started = new Worker(new URL('./tikz-worker.js', import.meta.url))
  started.on('message', message => {
    const job = jobs.get(message.id)
    if (job === undefined) return
    if (typeof message.svg === 'string') {
      job.finish(undefined, message.svg)
      return
    }
    const reason = typeof message.error === 'string' ? message.error : 'the embedded TeX engine could not compile this diagram'
    job.finish(new Error(reason))
    // A failed run may have left the engine's continuations pending; never reuse it.
    if (worker === started) dropWorker()
  })
  started.on('error', (error: unknown) => {
    if (worker !== started) return
    dropWorker(error instanceof Error ? error : new Error(String(error)))
  })
  started.on('exit', code => {
    if (worker !== started) return
    dropWorker(code === 0 ? undefined : new Error(`the TikZ compile worker exited with code ${code}`))
  })
  worker = started
  return started
}

/**
 * Discard the current worker, failing every job still waiting on it.
 * @param failure - the reason to report to those jobs.
 */
function dropWorker(failure?: Error): void {
  const current = worker
  worker = undefined
  const reason = failure ?? new Error('the TikZ compile worker stopped before answering')
  for (const job of [...jobs.values()]) job.finish(reason)
  if (current !== undefined) current.terminate().catch(() => {})
}

/**
 * Wrap a fence body in a document unless it already carries one.
 *
 * The embedded format is built from `\documentclass{article}`, so a full LaTeX document in
 * a fence must lose its own class line: two class commands abort the run.
 * @param source - the fence source.
 * @returns a complete LaTeX document.
 */
function documentOf(source) {
  const body = source.replace(/\\documentclass\s*(?:\[[^\]]*\])?\s*\{[^}]*\}/, '').trim()
  return /\\begin\s*\{document\}/.test(body) ? body : `\\begin{document}\n${body}\n\\end{document}`
}

/**
 * Split a fence into its own preamble and document body.
 *
 * A fence may be a bare `tikzpicture`, a document body, or a full LaTeX file; the local
 * backend supplies its own class, packages, and CJK setup, so only the user's extra
 * preamble lines and the body survive.
 * @param source - the fence source.
 * @returns the extra preamble and the body.
 */
function splitDocument(source) {
  const text = source.replace(/\\documentclass\s*(?:\[[^\]]*\])?\s*\{[^}]*\}/, '').trim()
  const begin = text.search(/\\begin\s*\{document\}/)
  if (begin < 0) return { preamble: '', body: text }
  const opening = text.indexOf('}', begin)
  const end = text.search(/\\end\s*\{document\}/)
  return {
    preamble: text.slice(0, begin).trim(),
    body: text.slice(opening + 1, end < 0 ? undefined : end).trim(),
  }
}

/**
 * Packages a fence needs but rarely declares, keyed by the environment it uses.
 *
 * The embedded format has none of these, and authors write `\begin{axis}` without a
 * `\usepackage`, so the local backend declares them for the fence that needs them instead of
 * loading every package into every local compile.
 */
const AUTO_PACKAGES = [
  {
    test: /\\begin\{(?:axis|semilogxaxis|semilogyaxis|loglogaxis|polaraxis|smithchart|ternaryaxis)\}/,
    packages: ['pgfplots'],
  },
  { test: /\\begin\{circuitikz\}/, packages: ['circuitikz'] },
  { test: /\\pgfcalendarmonth/, packages: ['pgfcalendar'] },
]

/**
 * Build the document the local XeLaTeX backend compiles.
 * @param source - the fence source.
 * @param settings - the resolved plugin configuration.
 * @returns the complete LaTeX document.
 */
function localDocument(source, settings) {
  const { preamble, body } = splitDocument(source)
  const needsCjk = foreignCharacters(source).length > 0
  const declared = new Set(
    [...source.matchAll(/\\usepackage\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}/g)]
      .flatMap(match => match[1].split(','))
      .map(name => name.trim())
      .filter(name => name !== ''),
  )
  const wanted = [
    ...AUTO_PACKAGES.filter(entry => entry.test.test(body)).flatMap(entry => entry.packages),
    ...settings.localPackages.split(',').map(name => name.trim()).filter(name => name !== ''),
  ]
  const lines = [
    '\\documentclass[border=2pt]{standalone}',
    '\\usepackage{tikz}',
    ...[...new Set(wanted)].filter(name => !declared.has(name)).map(name => `\\usepackage{${name}}`),
    needsCjk ? settings.cjkPreamble.trim() : '',
    settings.tikzLibraries.trim() === '' ? '' : `\\usetikzlibrary{${settings.tikzLibraries}}`,
    settings.addToPreamble.trim(),
    preamble,
    '\\begin{document}',
    body,
    '\\end{document}',
    '',
  ]
  return lines.filter(line => line !== '').join('\n')
}

/**
 * Well-known directories a TeX distribution installs its binaries into.
 *
 * The Host process keeps the `PATH` it started with, so a TeX distribution installed later
 * is invisible there; these candidates let a fresh install be found without a restart and
 * without editing the profile patch.
 * @returns existing candidate directories, most specific first.
 */
function defaultToolDirs() {
  const candidates: string[] = []
  if (process.platform === 'win32') {
    const roots = [
      process.env.LOCALAPPDATA === undefined ? undefined : join(process.env.LOCALAPPDATA, 'Programs'),
      process.env.ProgramFiles,
      process.env['ProgramFiles(x86)'],
    ]
    for (const root of roots) {
      if (typeof root !== 'string' || root === '') continue
      candidates.push(join(root, 'MiKTeX', 'miktex', 'bin', 'x64'))
      candidates.push(join(root, 'MiKTeX', 'miktex', 'bin'))
    }
    for (const drive of ['D:\\', 'C:\\']) {
      candidates.push(join(drive, 'Program Files', 'MiKTeX', 'miktex', 'bin', 'x64'))
      candidates.push(join(drive, 'texlive'))
    }
  } else {
    candidates.push(
      '/Library/TeX/texbin',
      '/usr/local/texlive/bin',
      '/opt/homebrew/bin',
      '/usr/local/bin',
      '/usr/bin',
    )
  }
  const found: string[] = []
  for (const candidate of candidates) {
    try {
      if (statSync(candidate).isDirectory()) found.push(candidate)
    } catch {
      // Most candidates do not exist on any one machine.
    }
  }
  return found
}

/**
 * Find one executable on the configured directory, the well-known TeX locations, then `PATH`.
 * @param name - the command name without an extension.
 * @param extraDir - a directory to search first, when configured.
 * @returns the absolute path, or undefined.
 */
function findExecutable(name, extraDir) {
  const extensions = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : ['']
  const directories = [
    ...(extraDir === '' ? [] : [extraDir]),
    ...defaultToolDirs(),
    ...(process.env.PATH ?? '').split(pathDelimiter).filter(directory => directory !== ''),
  ]
  for (const directory of directories) {
    for (const extension of extensions) {
      const candidate = join(directory, `${name}${extension}`)
      try {
        if (statSync(candidate).isFile()) return candidate
      } catch {
        // A missing candidate is the expected case on most of the PATH.
      }
    }
  }
  return undefined
}

/**
 * Resolve the local XeLaTeX toolchain, remembering an unavailable probe for a short while.
 * @param settings - the resolved plugin configuration.
 * @returns both executables, or undefined when the machine has no usable toolchain.
 */
function localToolchain(settings) {
  const now = Date.now()
  if (localBinaries !== undefined && (localBinaries.value !== undefined || now - localBinaries.at < PROBE_TTL_MS)) {
    return localBinaries.value
  }
  const xelatex = findExecutable('xelatex', settings.texBinDir)
  const dvisvgm = findExecutable('dvisvgm', settings.texBinDir)
  const value = xelatex !== undefined && dvisvgm !== undefined ? { xelatex, dvisvgm } : undefined
  localBinaries = { at: now, value }
  return value
}

/**
 * Run one child process with a deadline, collecting both streams.
 * @param command - the executable.
 * @param args - its arguments.
 * @param timeoutMs - how long it may run.
 * @param cwd - the working directory to start it in.
 * @returns the exit code and its output.
 */
function run(command: string, args: string[], timeoutMs: number, cwd: string): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      windowsHide: true,
      timeout: timeoutMs,
      killSignal: 'SIGKILL',
      stdio: ['ignore', 'pipe', 'pipe'],
      // A distribution that would otherwise open its own installer dialog installs quietly.
      env: { ...process.env, MIKTEX_AUTOINSTALL: '1', MIKTEX_ENABLE_INSTALLER: '1' },
    })
    let output = ''
    child.stdout.on('data', chunk => {
      output += chunk
    })
    child.stderr.on('data', chunk => {
      output += chunk
    })
    child.on('error', reject)
    child.on('close', code => resolve({ code, output }))
  })
}

/**
 * Give every SVG id a per-diagram prefix.
 *
 * Several diagrams are inlined into one page, so two files that both define `clip1` or
 * `page1` would otherwise share the first definition in the document.
 * @param svg - the rendered SVG.
 * @param prefix - a per-diagram prefix unique on the page.
 * @returns the SVG with namespaced ids and references.
 */
function namespaceIds(svg, prefix) {
  return svg.replace(
    /\bid=(?<q1>["'])(?<id>[^"']+)\k<q1>|url\(#(?<url>[^)]*)\)|(?<href>(?:xlink:)?href=(?<q2>["'])#)(?<ref>[^"']+)\k<q2>/g,
    (match, ...rest) => {
      const groups = rest.at(-1)
      if (typeof groups.id === 'string' && groups.id !== '') return `id=${groups.q1}${prefix}${groups.id}${groups.q1}`
      if (typeof groups.url === 'string' && groups.url !== '') return `url(#${prefix}${groups.url})`
      if (typeof groups.ref === 'string' && groups.ref !== '') return `${groups.href}${prefix}${groups.ref}${groups.q2}`
      return match
    },
  )
}

/**
 * Compile one TikZ fence with the local XeLaTeX toolchain.
 * @param source - the fence source.
 * @param settings - the resolved plugin configuration.
 * @param prefix - the per-diagram id prefix.
 * @returns the SVG markup.
 */
async function compileLocal(source: string, settings: Settings, prefix: string): Promise<string> {
  return await compileLocalDocument(localDocument(source, settings), settings, prefix)
}

/**
 * Compile one prebuilt document with the local toolchain and convert page 1 to SVG.
 * @param document - the complete LaTeX document.
 * @param settings - the resolved plugin configuration.
 * @param prefix - the per-diagram id prefix.
 * @returns the SVG markup.
 */
async function compileLocalDocument(document: string, settings: Settings, prefix: string): Promise<string> {
  const toolchain = localToolchain(settings)
  if (toolchain === undefined) {
    throw new Error('no local xelatex and dvisvgm were found on PATH (set texBinDir or install a TeX distribution)')
  }
  const directory = await mkdtemp(join(tmpdir(), 'dsh-tikz-'))
  const tex = join(directory, 'input.tex')
  const pdf = join(directory, 'input.pdf')
  const svg = join(directory, 'input.svg')
  try {
    await writeFile(tex, document, 'utf8')
    // Both tools run with the temporary directory as their working directory and relative
    // file names: a Windows short name such as `C:\Users\LISHEN~1\Temp` breaks TeX, which
    // treats `~` in a command-line file name as its active character.
    const compiled = await run(
      toolchain.xelatex,
      ['-interaction=nonstopmode', '-halt-on-error', '-no-shell-escape', 'input.tex'],
      settings.timeoutMs,
      directory,
    )
    if (compiled.code !== 0) {
      throw new Error(localDiagnosis(await readLog(join(directory, 'input.log')), compiled.output))
    }
    const converted = await run(
      toolchain.dvisvgm,
      ['--pdf', '--no-fonts', '--page=1', '--output=input.svg', 'input.pdf'],
      settings.timeoutMs,
      directory,
    )
    if (converted.code !== 0) {
      throw new Error(localDiagnosis('', converted.output, 'dvisvgm could not convert the compiled PDF'))
    }
    return namespaceIds(await readFile(svg, 'utf8'), `${prefix}-`)
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => {})
  }
}

/**
 * Read a compile log, tolerating its absence.
 * @param path - the log path.
 * @returns the log text, or an empty string.
 */
async function readLog(path) {
  try {
    return await readFile(path, 'utf8')
  } catch {
    return ''
  }
}

/**
 * Read the first diagnosis out of a XeLaTeX log or process output.
 * @param log - the `.log` file contents.
 * @param output - the process output, used when the log names nothing.
 * @param fallback - the message to use when neither carries a diagnosis.
 * @returns the diagnosis.
 */
function localDiagnosis(log, output, fallback = 'the local XeLaTeX engine could not compile this diagram') {
  for (const text of [log, output]) {
    const match = text.match(/^!\s+(.+)$/m)
    if (match !== null) return match[1].trim()
    const missing = text.match(/!\s+LaTeX Error: File `([^']+)' not found/)
    if (missing !== null) return `File \`${missing[1]}' not found`
  }
  return fallback
}

/**
 * Read the page count out of a XeLaTeX log.
 * @param log - the compile log text.
 * @returns the number of pages, at least one.
 */
function pageCount(log: string): number {
  const match = log.match(/Output written on [^(]*\((\d+) pages?\)/)
  const pages = match === null ? 1 : Number(match[1])
  return Number.isFinite(pages) && pages > 0 ? Math.min(pages, 20) : 1
}

/**
 * Build the document a `latex` fence typesets: the fence's own document when it declares a
 * class, otherwise an article that carries the fence body, amsmath, and the CJK setup.
 * @param source - the fence source.
 * @param settings - the resolved plugin configuration.
 * @returns the complete LaTeX document.
 */
function latexDocument(source: string, settings: Settings): string {
  const needsCjk = foreignCharacters(source).length > 0
  const cjk = needsCjk && !/\\(usepackage(\[[^\]]*\])?\{(?:ctex|xeCJK)\}|setCJKmainfont)/.test(source)
    ? settings.cjkPreamble.trim()
    : ''
  if (/\\documentclass/.test(source)) {
    return cjk === '' ? source : source.replace(/(\\documentclass(\[[^\]]*\])?\{[^}]*\})/, `$1\n${cjk}`)
  }
  const { preamble, body } = splitDocument(source)
  return [
    '\\documentclass[11pt]{article}',
    cjk,
    '\\usepackage{amsmath}',
    '\\usepackage{amssymb}',
    preamble,
    '\\begin{document}',
    body,
    '\\end{document}',
    '',
  ].filter(line => line !== '').join('\n')
}

/**
 * Typeset one `latex` fence as a page and answer with its SVG.
 * @param encoded - the base64url-encoded fence source.
 * @param settings - the resolved plugin configuration.
 * @returns the SVG, or a JSON error with the TeX diagnosis.
 */
async function renderPage(encoded: string, settings: Settings): Promise<Response> {
  const source = decode(encoded)
  if (source === undefined) return json(400, { error: 'the document source is not valid base64url text' })
  if (source.trim().length === 0) return json(400, { error: 'the document source is empty' })
  const size = Buffer.byteLength(source, 'utf8')
  if (size > settings.maxSourceBytes) {
    return json(413, { error: `the document source is ${size} bytes, above the ${settings.maxSourceBytes}-byte limit` })
  }
  if (localToolchain(settings) === undefined) {
    return json(503, {
      error: 'typesetting a LaTeX page needs a local TeX distribution (xelatex and dvisvgm); install one or set texBinDir',
    })
  }
  const key = createHash('sha1')
    .update(`page\u0000${settings.maxSourceBytes}\u0000${settings.cjkPreamble}\u0000${settings.addToPreamble}\u0000${source}`)
    .digest('hex')
  const cached = cache.get(key)
  if (cached !== undefined) return svg(cached)
  const running = inflight.get(key)
  if (running !== undefined) {
    try {
      return svg(await running)
    } catch (error) {
      return json(422, { error: messageOf(error) })
    }
  }
  const job = (async () => {
    const pages = (await compileLocalPages(latexDocument(source, settings), settings, key.slice(0, 8)))
      .map(markup => themeNeutral(markup))
    remember(key, JSON.stringify({ pages }), settings.cacheEntries)
    return pages
  })()
  inflight.set(key, job)
  try {
    return pagesResponse(JSON.stringify({ pages: await job }))
  } catch (error) {
    return json(422, { error: messageOf(error) })
  } finally {
    inflight.delete(key)
  }
}

/**
 * Typeset one document with the local toolchain, one SVG per page.
 * @param document - the complete LaTeX document.
 * @param settings - the resolved plugin configuration.
 * @param prefix - the per-page id prefix.
 * @returns the SVGs, in page order.
 */
async function compileLocalPages(document: string, settings: Settings, prefix: string): Promise<string[]> {
  const toolchain = localToolchain(settings)
  if (toolchain === undefined) throw new Error('no local xelatex and dvisvgm were found on PATH')
  const directory = await mkdtemp(join(tmpdir(), 'dsh-tikz-'))
  try {
    await writeFile(join(directory, 'input.tex'), document, 'utf8')
    const compiled = await run(
      toolchain.xelatex,
      ['-interaction=nonstopmode', '-halt-on-error', '-no-shell-escape', 'input.tex'],
      settings.timeoutMs,
      directory,
    )
    const log = await readLog(join(directory, 'input.log'))
    if (compiled.code !== 0) throw new Error(localDiagnosis(log, compiled.output))
    const count = pageCount(log)
    const pages: string[] = []
    for (let page = 1; page <= count; page += 1) {
      const converted = await run(
        toolchain.dvisvgm,
        ['--pdf', '--no-fonts', `--page=${page}`, `--output=page-${page}.svg`, 'input.pdf'],
        settings.timeoutMs,
        directory,
      )
      if (converted.code !== 0) throw new Error(localDiagnosis('', converted.output, 'dvisvgm could not convert the compiled PDF'))
      const markup = await readFile(join(directory, `page-${page}.svg`), 'utf8')
      pages.push(namespaceIds(markup, `${prefix}-${page}-`))
    }
    return pages
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => {})
  }
}

/**
 * Decide which engine serves one diagram.
 * @param source - the fence source.
 * @param settings - the resolved plugin configuration.
 * @returns `xelatex` or `wasm`, or undefined when the requested engine is unavailable.
 */
function engineFor(source, settings) {
  if (settings.engine === 'wasm') return 'wasm'
  const local = localToolchain(settings)
  if (settings.engine === 'xelatex') return local === undefined ? undefined : 'xelatex'
  // `auto`: the embedded engine stays the default, and only a diagram it cannot typeset
  // (CJK and other non-ASCII text) is routed to a local toolchain when one exists.
  if (local !== undefined && foreignCharacters(source).length > 0) return 'xelatex'
  return 'wasm'
}

/**
 * Whether a failure means the engine lacks a package or environment rather than the fence
 * being wrong: those are the cases a fuller TeX installation can compile.
 * @param error - the failed compile.
 * @returns true when another engine may succeed.
 */
function capabilityFailure(error) {
  return /File `[^']+' not found|Environment \w+ undefined|Package \S+ Error|Undefined control sequence/.test(messageOf(error))
}

/**
 * Characters the embedded TeX engine cannot typeset, ignoring `%` comments, which TeX
 * discards while reading. The format is e-TeX with Computer Modern only: it has neither a
 * CJK package (`CJKutf8`, `ctex`) nor CJK fonts, so any other code point aborts the run in
 * `inputenc` with a message nobody can act on.
 * @param source - the fence source.
 * @returns the distinct offending characters, in source order.
 */
function foreignCharacters(source) {
  const readable = source
    .split('\n')
    .map(line => line.replace(/(?<!\\)%.*$/, ''))
    .join('\n')
  return [...new Set(readable.match(/[^\t\n\r\x20-\x7E]/gu) ?? [])]
}

/**
 * Let the diagram follow the host theme: black ink becomes the current text color.
 * @param svg - the rendered SVG.
 * @returns the SVG with inherited ink and responsive sizing.
 */
function themeNeutral(svg) {
  return svg
    .replace(/\b(stroke|fill)="(?:#000000|#000|black|rgb\(0,\s*0,\s*0\))"/gi, '$1="currentColor"')
    .replace(/<svg\b([^>]*)>/, (whole, attributes) => {
      let next = attributes
      if (!/\bfill=/.test(next)) next += ' fill="currentColor"'
      if (!/\bstyle=/.test(next)) next += ' style="max-width:100%;height:auto"'
      return `<svg${next}>`
    })
}

/**
 * Resolve the installed engine package directory.
 * @returns the package root.
 */
function engineDirectory() {
  return dirname(require.resolve('node-tikzjax/package.json'))
}

/**
 * Serve the Computer Modern stylesheet with engine-relative font URLs rewritten to this route.
 * @returns the stylesheet response.
 */
async function fontStylesheet() {
  const css = await readFile(join(engineDirectory(), 'css', 'fonts.css'), 'utf8')
  const rewritten = css.replace(/url\((['"]?)bakoma\/ttf\//g, `url($1${ROUTE_PREFIX}fonts/bakoma/ttf/`)
  return new Response(rewritten, {
    headers: { 'content-type': 'text/css; charset=utf-8', 'cache-control': CACHE_CONTROL },
  })
}

/**
 * Serve one font file from the engine package.
 * @param name - the path below `fonts/`.
 * @returns the font response, or 404 for anything outside the shipped faces.
 */
async function fontFile(name) {
  if (!FONT_PATH.test(name)) return json(404, { error: 'unknown font' })
  try {
    const bytes = await readFile(join(engineDirectory(), 'css', name))
    return new Response(new Uint8Array(bytes), {
      headers: { 'content-type': 'font/ttf', 'cache-control': CACHE_CONTROL },
    })
  } catch {
    return json(404, { error: 'unknown font' })
  }
}

/**
 * Decode a base64url path segment into UTF-8 text.
 * @param encoded - the path segment.
 * @returns the source, or undefined when the segment is not base64url.
 */
function decode(encoded) {
  if (!/^[A-Za-z0-9_-]+$/.test(encoded)) return undefined
  return Buffer.from(encoded, 'base64url').toString('utf8')
}

/**
 * Build a response carrying one document's pages.
 * @param body - the JSON body, already serialized.
 * @returns the response.
 */
function pagesResponse(body: string): Response {
  return new Response(body, {
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': CACHE_CONTROL },
  })
}

/**
 * Build an SVG response.
 * @param body - the SVG markup.
 * @returns the response.
 */
function svg(body) {
  return new Response(body, {
    headers: { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': CACHE_CONTROL },
  })
}

/**
 * Build a JSON response.
 * @param code - the HTTP status.
 * @param body - the JSON body.
 * @returns the response.
 */
function json(code, body) {
  return new Response(JSON.stringify(body), {
    status: code,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

/**
 * Read a failure message, however the engine threw.
 * @param error - the thrown value.
 * @returns the message.
 */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Internal helpers exposed for this bundle's own checks. Not part of the plugin contract:
 * the Loader reads only `apply` and `Config`.
 */
export const internals = { splitDocument, localDocument, findExecutable, engineFor, foreignCharacters, localDiagnosis, namespaceIds, defaultToolDirs }

/**
 * Read or write this plugin's configuration for the Plugins page.
 *
 * `GET` reports the effective configuration, the detected local toolchain, and whether this
 * profile can persist a change. `POST` accepts a partial configuration, validates the
 * complete candidate, and submits it through the profile's config editor, which applies it
 * (restarting this plugin) and leaves the file untouched on any rejection.
 * @param request - the node request.
 * @param response - the node response.
 * @param settings - the resolved plugin configuration.
 * @param tools - the profile bindings captured by {@link apply}.
 */
async function handleConfig(request, response, settings, tools) {
  const method = request.method ?? 'GET'
  if (method === 'GET' || method === 'HEAD') {
    const local = localToolchain(settings)
    writeJson(response, 200, {
      values: settings,
      local: local === undefined ? null : { xelatex: local.xelatex, dvisvgm: local.dvisvgm },
      writable: tools.editor() !== undefined && tools.entry() !== undefined,
      entry: tools.entry() === undefined ? null : String(tools.entry().id ?? tools.entry().options?.id ?? ''),
    }, method === 'HEAD')
    return
  }
  if (method !== 'POST') {
    response.writeHead(405, { allow: 'GET, HEAD, POST', 'content-type': 'text/plain; charset=utf-8' })
    response.end('method not allowed')
    return
  }
  const editor = tools.editor()
  const entry = tools.entry()
  if (editor === undefined || entry === undefined) {
    writeJson(response, 409, { error: 'this profile cannot save configuration' })
    return
  }
  let patch
  try {
    patch = JSON.parse(await readBody(request))
  } catch {
    writeJson(response, 400, { error: 'the request body is not a JSON object' })
    return
  }
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
    writeJson(response, 400, { error: 'the request body is not a JSON object' })
    return
  }
  try {
    await editor.edit(entry, current => ({ ...(current ?? {}), ...patch }))
    writeJson(response, 200, { ok: true })
  } catch (error) {
    writeJson(response, 422, { error: messageOf(error) })
  }
}

/**
 * Read a request body as UTF-8 text, bounded so a stray client cannot exhaust memory.
 * @param request - the node request.
 * @returns the body text.
 */
function readBody(request: IncomingMessage, limit = 65536): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    let size = 0
    const chunks: Buffer[] = []
    request.on('data', chunk => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('the request body is too large'))
        request.destroy()
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    request.on('error', reject)
  })
}

/**
 * Write one JSON response from a node handler route.
 * @param response - the node response.
 * @param code - the HTTP status.
 * @param body - the JSON body.
 * @param head - whether this is a `HEAD` request carrying no body.
 */
function writeJson(response, code, body, head = false) {
  const payload = JSON.stringify(body)
  response.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
  })
  response.end(head ? undefined : payload)
}

/**
 * Register the render and configuration routes once the Web carrier is available.
 * @param ctx - the plugin context.
 * @param config - the validated configuration.
 */
export function apply(ctx: HostContext, config: Settings): void {
  const settings = config
  // The row this plugin was loaded as, and the editor that writes the profile patch.
  const entry = ctx.fiber?.entry
  const editor = () => ctx.get('configEditor')
  const tools = { entry: () => entry, editor }
  // One worker serves this plugin only; unloading the plugin ends it.
  ctx.effect(() => () => dropWorker(), 'tikz-diagrams: compile worker')
  ctx.inject(['systemPrompt'], promptCtx => {
    promptCtx.effect(
      () => promptCtx.systemPrompt.section({ name: 'plugin:tikz-diagrams', order: 700, text: PROMPT_TEXT }),
      'tikz-diagrams: prompt section',
    )
  })
  ctx.inject(['webServer'], webCtx => {
    webCtx.effect(
      () => webCtx.webServer.register({ kind: 'prefix', path: ROUTE, resource: request => serve(request, settings) }),
      'tikz-diagrams: render route',
    )
    webCtx.effect(
      () => webCtx.webServer.register({
        kind: 'exact',
        path: CONFIG_ROUTE,
        handler: (request, response) => {
          handleConfig(request, response, settings, tools).catch(error => {
            try {
              writeJson(response, 500, { error: messageOf(error) })
            } catch {
              // The connection is already gone; nothing left to report on.
            }
          })
        },
      }),
      'tikz-diagrams: config route',
    )
  })
}