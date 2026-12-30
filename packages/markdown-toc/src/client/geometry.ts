/** Bounds of the reading area, excluding the composer overlay. */
export function readingBounds(root: HTMLElement) {
  const box = root.getBoundingClientRect()
  const composer = root.querySelector<HTMLElement>('[data-composer-seat]')
  const edge = composer?.getBoundingClientRect().top
  const bottom = edge !== undefined && edge > box.top ? Math.min(edge, box.bottom) : box.bottom
  const tail = root.scrollHeight - root.clientHeight - root.scrollTop < 3
  return { top: box.top, bottom, tail }
}

/**
 * Side-conversation overlays live in a body portal. DSH raises a fullscreen
 * sidebar pane to layer 40 (floating panels use 60), so stay above the pane
 * only while it is fullscreen and below ordinary frame overlays otherwise.
 */
export function sideOverlayLayer(root: HTMLElement) {
  const panel = root.closest<HTMLElement>('[data-sidebar-right-panel]')
  return panel?.getAttribute('data-sidebar-right-panel') === 'fullscreen' ? 45 : 15
}
