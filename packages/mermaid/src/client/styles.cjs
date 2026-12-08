/**
 * Stylesheet of the fence layer and its full-screen viewer, injected once by `apply`.
 *
 * Every color, radius, and font comes from `--dsw-*` tokens so both surfaces
 * follow the active light or dark palette. The in-card block copies the shipped
 * Markdown code block (`FenceCodeBlock`): a 16 px block radius, a 9 px/14 px
 * banner, and a 16 px content inset, with no outer margin because the fence
 * seat around a Markdown fence already spaces it. The viewer copies the host
 * dialog chrome (fixed layer at z-index 1000, masked backdrop, panel radius and
 * elevation) from the primitives' Modal.
 *
 * Zoom is a `zoom` multiplier on the SVG itself: it scales the artwork and its
 * layout box uniformly, so the natural-size cap keeps a small diagram small
 * while a zoomed one overflows into the scroll container.
 */
exports.STYLES = `
.dsh-mermaid {
  position: relative;
  background: var(--dsw-alias-markdown-code-block);
  border-radius: var(--dsw-radius-lg);
  color: var(--dsw-alias-label-primary);
}
.dsh-mermaid__banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 9px 14px;
  background: var(--dsw-alias-markdown-code-block-banner);
  border-top-left-radius: var(--dsw-radius-lg);
  border-top-right-radius: var(--dsw-radius-lg);
  font: 11px/18px var(--dsw-font-family);
  color: var(--dsw-alias-label-secondary);
}
.dsh-mermaid__label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-mermaid__actions {
  display: flex;
  align-items: center;
  gap: 6px;
}
.dsh-mermaid__zoom {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}
.dsh-mermaid__zoom-level {
  min-width: 36px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.dsh-mermaid__action {
  flex: none;
  margin: 0;
  padding: 2px 6px;
  border: 0;
  border-radius: var(--dsw-radius-xs);
  background: none;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.dsh-mermaid__action:hover {
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-layer-1);
}
.dsh-mermaid__action:disabled {
  opacity: 0.4;
  cursor: default;
}
.dsh-mermaid__action:disabled:hover {
  color: inherit;
  background: none;
}
.dsh-mermaid__action:focus-visible {
  outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: 1px;
}
.dsh-mermaid__canvas {
  display: flex;
  padding: 16px;
  overflow-x: auto;
  border-bottom-left-radius: var(--dsw-radius-lg);
  border-bottom-right-radius: var(--dsw-radius-lg);
}
.dsh-mermaid__canvas > svg,
.dsh-mermaid__viewer-body > svg {
  display: block;
  flex: none;
  /* Auto margins centre the artwork while it fits and collapse to zero once it
     overflows, so both scroll directions stay reachable and nothing jumps. */
  margin: auto;
  max-width: none !important;
  height: auto;
}
/* The card keeps a small diagram at its natural size instead of blowing it up to
   the message width; the viewer is there to use the space, bounded so a two-node
   diagram cannot fill a wide screen. */
.dsh-mermaid__canvas > svg {
  width: min(
    calc(100% * var(--dsh-mermaid-zoom, 1)),
    calc(var(--dsh-mermaid-natural, 100%) * var(--dsh-mermaid-zoom, 1))
  );
}
.dsh-mermaid__viewer-body > svg {
  width: min(
    calc(100% * var(--dsh-mermaid-zoom, 1)),
    calc(var(--dsh-mermaid-natural, 100%) * 3 * var(--dsh-mermaid-zoom, 1))
  );
}
/* A zoomed diagram scrolls both ways inside a bounded card. */
.dsh-mermaid__canvas[data-zoomed='true'] {
  max-height: 70vh;
  overflow: auto;
}
.dsh-mermaid__status {
  font: 11px/18px var(--dsw-font-family);
  color: var(--dsw-alias-label-secondary);
}
.dsh-mermaid__source {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: pre;
  border: 0;
}
.dsh-mermaid__error {
  margin: 0 0 8px;
  padding: 10px 14px;
  background: var(--dsw-alias-markdown-code-block);
  border-radius: var(--dsw-radius-lg);
  color: var(--dsw-alias-state-error-primary);
  font: 11px/18px var(--dsw-font-family);
}
.dsh-mermaid__error-title {
  margin: 0;
  font: inherit;
}
.dsh-mermaid__error-detail {
  margin: 6px 0 0;
  max-height: 200px;
  overflow: auto;
  color: var(--dsw-alias-label-secondary);
  font: var(--dsw-font-markdown-code-block);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.dsh-mermaid__viewer {
  pointer-events: auto;
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: max(24px, var(--dsh-frame-overlay-top, 24px)) 24px;
}
.dsh-mermaid__viewer-mask {
  position: absolute;
  inset: var(--dsh-frame-chrome-top, 0px) 0 0;
  background: var(--dsw-alias-bg-mask-1);
  backdrop-filter: var(--dsw-mask-blur);
}
.dsh-mermaid__viewer-panel {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  overflow: hidden;
  border-radius: var(--dsw-radius-panel);
  background: var(--dsw-alias-bg-layer-2);
  box-shadow: var(--dsw-elevation-prominent);
}
/* The panel clips to its own radius, so its banner strip carries none. */
.dsh-mermaid__viewer-header {
  border-radius: 0;
}
.dsh-mermaid__viewer-body {
  flex: 1;
  min-height: 0;
  display: flex;
  padding: 16px;
  overflow: auto;
  background: var(--dsw-alias-markdown-code-block);
  cursor: grab;
}
.dsh-mermaid__viewer-body[data-dragging='true'] {
  cursor: grabbing;
}
`
