/**
 * Lazy Mermaid renderer, loaded as `client.mermaid.js` on the first diagram.
 *
 * The whole Mermaid distribution lives in this chunk so the plugin entry stays
 * small: the shell only downloads and evaluates it when a ```mermaid fence
 * actually reaches the settled state.
 */
const mermaidModule = require('mermaid')
const mermaid = mermaidModule.default === undefined ? mermaidModule : mermaidModule.default

/**
 * Mermaid keeps per-diagram-type parsers and databases, so renders are
 * serialized here: one reply can settle several fences in the same commit, and
 * overlapping renders of one diagram type must not share parser state.
 */
let queue = Promise.resolve()

/**
 * Render one fence body to an SVG string.
 * @param {{ id: string, code: string, variables: Record<string, string | boolean> }} request
 * @returns {Promise<string>} the SVG markup, with sanitized labels.
 */
exports.render = function render(request) {
  const run = () => draw(request)
  const result = queue.then(run, run)
  // The chain itself must never stay rejected, or every later diagram inherits the failure.
  queue = result.then(() => undefined, () => undefined)
  return result
}

async function draw(request) {
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    suppressErrorRendering: true,
    theme: 'base',
    themeVariables: request.variables,
    fontFamily: request.variables.fontFamily,
    flowchart: { htmlLabels: true, useMaxWidth: true },
    sequence: { useMaxWidth: true },
    gantt: { useMaxWidth: true },
    class: { useMaxWidth: true },
    state: { useMaxWidth: true },
    er: { useMaxWidth: true },
  })
  const result = await mermaid.render(request.id, request.code)
  return result.svg
}
