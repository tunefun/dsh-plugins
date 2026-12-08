/**
 * Lazy Mermaid renderer, loaded as `client.mermaid.js` on the first diagram.
 *
 * The whole Mermaid distribution lives in this chunk so the plugin entry stays
 * small: the shell only downloads and evaluates it when a ```mermaid fence
 * actually reaches the settled state.
 */
import mermaid from 'mermaid'
import type { MermaidConfig } from 'mermaid'
import type { ThemeVariables } from './palette'

/** One fence's render request, crossing from the layer into this chunk. */
export interface RenderRequest {
  /** Unique DOM id for the render, so parallel diagrams never collide. */
  readonly id: string
  /** The fence body. */
  readonly code: string
  /** Resolved Mermaid theme variables for the active palette. */
  readonly variables: ThemeVariables
}

/**
 * Mermaid keeps per-diagram-type parsers and databases, so renders are
 * serialized here: one reply can settle several fences in the same commit, and
 * overlapping renders of one diagram type must not share parser state.
 */
let queue: Promise<unknown> = Promise.resolve()

/**
 * Render one fence body to an SVG string.
 * @param request - the fence and its palette.
 * @returns the SVG markup, with sanitized labels.
 */
export function render(request: RenderRequest): Promise<string> {
  const run = (): Promise<string> => draw(request)
  const result = queue.then(run, run)
  // The chain itself must never stay rejected, or every later diagram inherits the failure.
  queue = result.then(() => undefined, () => undefined)
  return result
}

/**
 * Initialize Mermaid for the active palette and draw one fence.
 * @param request - the fence and its palette.
 * @returns the SVG markup.
 */
async function draw(request: RenderRequest): Promise<string> {
  const config: MermaidConfig = {
    startOnLoad: false,
    securityLevel: 'strict',
    suppressErrorRendering: true,
    theme: 'base',
    themeVariables: request.variables,
    fontFamily: String(request.variables.fontFamily),
    flowchart: { htmlLabels: true, useMaxWidth: true },
    sequence: { useMaxWidth: true },
    gantt: { useMaxWidth: true },
    class: { useMaxWidth: true },
    state: { useMaxWidth: true },
    er: { useMaxWidth: true },
  }
  mermaid.initialize(config)
  const result = await mermaid.render(request.id, request.code)
  return result.svg
}
