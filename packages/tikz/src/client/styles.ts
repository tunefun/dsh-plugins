/**
 * Stylesheet of the fence card and its full-screen viewer, injected once by `apply`.
 *
 * Every color, radius, and font comes from `--dsw-*` tokens so both surfaces follow the
 * active light or dark palette. The card copies the shipped Markdown code block, and the
 * configuration rows copy the shipped settings form.
 */
export const STYLES = `
.dsh-tikz {
  position: relative;
  background: var(--dsw-alias-markdown-code-block);
  border-radius: var(--dsw-radius-lg);
  color: var(--dsw-alias-label-primary);
}
.dsh-tikz__banner {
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
.dsh-tikz__label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-tikz__actions {
  display: flex;
  align-items: center;
  gap: 6px;
}
.dsh-tikz__zoom {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}
.dsh-tikz__zoom-level {
  min-width: 36px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.dsh-tikz__action {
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
.dsh-tikz__action:hover {
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-layer-1);
}
.dsh-tikz__action:disabled {
  opacity: 0.4;
  cursor: default;
}
.dsh-tikz__action:disabled:hover {
  color: inherit;
  background: none;
}
.dsh-tikz__action:focus-visible {
  outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: 1px;
}
.dsh-tikz__canvas {
  display: flex;
  padding: 16px;
  overflow-x: auto;
  border-bottom-left-radius: var(--dsw-radius-lg);
  border-bottom-right-radius: var(--dsw-radius-lg);
}
.dsh-tikz__canvas > svg,
.dsh-tikz__viewer-body > svg {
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
.dsh-tikz__canvas > svg {
  width: min(
calc(100% * var(--dsh-tikz-zoom, 1)),
calc(var(--dsh-tikz-natural, 100%) * var(--dsh-tikz-zoom, 1))
  );
}
.dsh-tikz__viewer-body > svg {
  width: min(
calc(100% * var(--dsh-tikz-zoom, 1)),
calc(var(--dsh-tikz-natural, 100%) * 3 * var(--dsh-tikz-zoom, 1))
  );
}
/* A zoomed diagram scrolls both ways inside a bounded card. */
.dsh-tikz__canvas[data-zoomed='true'] {
  max-height: 70vh;
  overflow: auto;
}
.dsh-tikz__status {
  font: 11px/18px var(--dsw-font-family);
  color: var(--dsw-alias-label-secondary);
}
.dsh-tikz__note {
  padding: 9px 14px;
  font: 11px/18px var(--dsw-font-family);
  color: var(--dsw-alias-label-secondary);
}
.dsh-tikz__source {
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
.dsh-tikz__error {
  margin: 0 0 8px;
  padding: 10px 14px;
  background: var(--dsw-alias-markdown-code-block);
  border-radius: var(--dsw-radius-lg);
  color: var(--dsw-alias-state-error-primary);
  font: 11px/18px var(--dsw-font-family);
}
.dsh-tikz__error-title {
  margin: 0;
  font: inherit;
}
.dsh-tikz__error-detail {
  margin: 6px 0 0;
  max-height: 200px;
  overflow: auto;
  color: var(--dsw-alias-label-secondary);
  font: var(--dsw-font-markdown-code-block);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.dsh-tikz__viewer {
  pointer-events: auto;
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: max(24px, var(--dsh-frame-overlay-top, 24px)) 24px;
}
.dsh-tikz__viewer-mask {
  position: absolute;
  inset: var(--dsh-frame-chrome-top, 0px) 0 0;
  background: var(--dsw-alias-bg-mask-1);
  backdrop-filter: var(--dsw-mask-blur);
}
.dsh-tikz__viewer-panel {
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
.dsh-tikz__viewer-header {
  border-radius: 0;
}
.dsh-tikz__viewer-body {
  flex: 1;
  min-height: 0;
  display: flex;
  padding: 16px;
  overflow: auto;
  background: var(--dsw-alias-markdown-code-block);
  cursor: grab;
}
.dsh-tikz__viewer-body[data-dragging='true'] {
  cursor: grabbing;
}
/* The configuration page copies the shipped settings form: one field per row, a hairline
   between rows, a 13px label above its control, and the hint under it in tertiary ink. */
.dsh-tikz-form {
  display: flex;
  flex-direction: column;
}
.dsh-tikz-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px 0;
}
.dsh-tikz-field + .dsh-tikz-field {
  border-top: 0.5px solid var(--dsw-alias-border-l2);
}
.dsh-tikz-field-label {
  font-size: 13px;
  font-weight: 500;
  line-height: 1.5;
  color: var(--dsw-alias-label-primary);
}
.dsh-tikz-control {
  box-sizing: border-box;
  width: 100%;
  max-width: 520px;
  height: 34px;
  padding: 0 12px;
  border: 0.5px solid var(--dsw-alias-border-l4);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-3);
  font: inherit;
  font-size: 13px;
  line-height: 1.5;
  color: var(--dsw-alias-label-primary);
}
.dsh-tikz-control:focus-visible {
  outline: none;
  border-color: var(--dsw-alias-state-business-primary);
}
.dsh-tikz-control:disabled {
  color: var(--dsw-alias-label-tertiary);
  cursor: default;
}
.dsh-tikz-control[data-invalid='true'] {
  border-color: var(--dsw-alias-state-error-primary);
}
.dsh-tikz-hint {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-label-tertiary);
}
.dsh-tikz-invalid {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-state-error-primary);
}
.dsh-tikz-actions {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  padding-top: 4px;
}
.dsh-tikz-button {
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 4px 12px;
  border: none;
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-state-business-primary);
  color: var(--dsw-alias-label-on-color);
  font-size: 14px;
  line-height: 22px;
  cursor: pointer;
}
.dsh-tikz-button:disabled {
  cursor: not-allowed;
  opacity: 0.4;
}
.dsh-tikz-button:focus-visible {
  outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: 1px;
}
`
