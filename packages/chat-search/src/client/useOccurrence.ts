import * as React from 'react'
import type { SearchController } from './controller'

/** One resolved conversation occurrence: its content element, scrollport, and stable id. */
export interface SearchOccurrence {
  readonly id: number
  readonly content: HTMLElement
  readonly scrollRoot: HTMLElement
}

const LOCATE_RETRY_FRAMES = 30

/**
 * Resolve the conversation content element around a mounted marker, retrying
 * briefly while the surrounding tree finishes mounting, and close the
 * occurrence's find bar when the owner unmounts or changes.
 * @param controller - shared find-bar open state.
 * @param locate - resolve the enclosing `[data-conversation-content]` element.
 * @returns the resolved occurrence, or null before it is found.
 */
export function useSearchOccurrence(
  controller: SearchController,
  locate: () => HTMLElement | null,
): SearchOccurrence | null {
  const [occurrence, setOccurrence] = React.useState<SearchOccurrence | null>(null)
  const idRef = React.useRef<number | null>(null)

  React.useLayoutEffect(() => {
    let frame = 0
    let attempts = 0
    let disposed = false
    const tryLocate = (): void => {
      if (disposed) return
      const content = locate()
      if (content !== null) {
        const id = controller.occurrenceOf(content)
        idRef.current = id
        setOccurrence({
          id,
          content,
          scrollRoot: content.querySelector<HTMLElement>('[data-conversation-scroll]') ?? content,
        })
        return
      }
      attempts += 1
      if (attempts < LOCATE_RETRY_FRAMES) frame = requestAnimationFrame(tryLocate)
    }
    tryLocate()
    return () => {
      disposed = true
      if (frame !== 0) cancelAnimationFrame(frame)
      const id = idRef.current
      idRef.current = null
      if (id !== null) controller.close(id)
    }
  }, [controller, locate])

  return occurrence
}
