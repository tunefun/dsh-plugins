/** Bounds of the reading area, excluding the composer overlay. */
export function readingBounds(root: HTMLElement) {
  const box = root.getBoundingClientRect()
  const composer = root.querySelector<HTMLElement>('[data-composer-seat]')
  const edge = composer?.getBoundingClientRect().top
  const bottom = edge !== undefined && edge > box.top ? Math.min(edge, box.bottom) : box.bottom
  const tail = root.scrollHeight - root.clientHeight - root.scrollTop < 3
  return { top: box.top, bottom, tail }
}
