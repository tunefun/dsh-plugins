import { readingBounds } from './geometry'
import type { Cleanup, Heading } from './types'

/** Observe headings only while the outline is open; find the active one in O(log H). */
export function observeHeadings(
  root: HTMLElement,
  items: Heading[],
  onChange: (index: number) => void,
): Cleanup {
  let frame = 0
  let active = -1

  function measure() {
    frame = 0
    if (!items.length) return
    const { top, bottom, tail } = readingBounds(root)
    const line = tail ? bottom : top + Math.min(90, (bottom - top) * 0.2)
    let low = 0
    let high = items.length - 1
    let index = 0
    while (low <= high) {
      const middle = (low + high) >> 1
      if (items[middle].el.getBoundingClientRect().top <= line) {
        index = middle
        low = middle + 1
      } else {
        high = middle - 1
      }
    }
    if (index !== active) {
      active = index
      onChange(index)
    }
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(measure)
  }

  const intersection = new IntersectionObserver(schedule, { root, threshold: 0 })
  for (const item of items) intersection.observe(item.el)
  root.addEventListener('scroll', schedule, { passive: true })
  schedule()

  return () => {
    intersection.disconnect()
    root.removeEventListener('scroll', schedule)
    if (frame) cancelAnimationFrame(frame)
  }
}
