/**
 * TeX worker: compiles one diagram per message and never touches the Host's thread.
 *
 * The engine (`node-tikzjax`) drives TeX through `setTimeout` continuations and keeps its
 * WASM memory in module state. A failed run can leave one of those continuations pending
 * after the memory is dropped, and the later write throws inside a timer — an uncaught
 * exception that would end the Host process. Running it in a worker confines that to a
 * thread the Host can terminate, and this file reports a failure instead of throwing.
 */
import { parentPort } from 'node:worker_threads'
import engineModule from 'node-tikzjax'

/** The engine's compile function, however its CommonJS default arrives. */
type Compile = (input: string, options?: Record<string, unknown>) => Promise<string>

const raw = engineModule as unknown as Compile | { default: Compile }
const tex2svg: Compile = typeof raw === 'function' ? raw : raw.default

/** Preamble options forwarded from the Host configuration. */
interface CompileOptions {
  readonly tikzLibraries?: string
  readonly addToPreamble?: string
}

/** One compile request from the Host. */
interface CompileRequest {
  readonly id: number
  readonly document: string
  readonly options?: CompileOptions
}

/** One compile answer for the Host. */
interface CompileReply {
  readonly id: number
  readonly svg?: string
  readonly error?: string
}

/**
 * Read the first TeX error out of a captured engine log.
 * @param lines - the captured log lines.
 * @returns the diagnosis, or undefined when the log carries none.
 */
function diagnose(lines: readonly string[]): string | undefined {
  for (const [index, line] of lines.entries()) {
    if (!line.startsWith('! ')) continue
    const headline = line.slice(2).trim()
    // A `l.<line>` follow-up names the offending input line; anything else is log noise.
    const detail = (lines[index + 1] ?? '').trim()
    return /^l\./.test(detail) ? `${headline} (${detail})` : headline
  }
  return undefined
}

/**
 * Compile one document, capturing the engine's TeX log for the failure message.
 * @param document - the complete LaTeX document.
 * @param options - the preamble options.
 * @returns either the SVG markup or the diagnosis.
 */
async function compile(
  document: string,
  options: CompileOptions,
): Promise<{ svg: string } | { error: string }> {
  const lines: string[] = []
  const write = console.log
  // The engine reports TeX diagnostics through console.log; capture them for this run.
  console.log = (...args: unknown[]) => {
    lines.push(args.map(argument => String(argument)).join(' '))
  }
  try {
    return { svg: await tex2svg(document, { ...options, showConsole: true }) }
  } catch {
    return { error: diagnose(lines) ?? 'the embedded TeX engine could not compile this diagram' }
  } finally {
    console.log = write
  }
}

parentPort?.on('message', async (message: CompileRequest) => {
  const result = await compile(message.document, message.options ?? {})
  const reply: CompileReply = { id: message.id, ...result }
  parentPort?.postMessage(reply)
})
