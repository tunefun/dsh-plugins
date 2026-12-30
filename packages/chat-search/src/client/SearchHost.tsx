import * as React from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type { SearchController } from './controller'
import { FindBar } from './FindBar'
import { isElementVisible } from './resolve'
import { useSearchOccurrence } from './useOccurrence'

type Props = PropsRuntime<'conversation.composer.dock'>
  & PropsLocale<'tunefunChatSearch'>
  & InjectFace<{ controller: SearchController }>

/**
 * Headless host inside every Conversation composer dock (main and embedded).
 * It adds no button: Mod+F opens the bar for the conversation that owns focus,
 * and this host renders that occurrence's portalled find bar while open.
 * @param props - standard composer-dock props, injected controller, and localized copy.
 * @returns a hidden location marker plus the portalled find bar while open.
 */
export function SearchHost({ sessionId, useDocumentPortal, controller, t }: Props) {
  const Portal = useDocumentPortal()
  const marker = React.useRef<HTMLSpanElement>(null)
  const locate = React.useCallback(
    () => marker.current?.closest<HTMLElement>('[data-conversation-content]') ?? null,
    [sessionId],
  )
  const occurrence = useSearchOccurrence(controller, locate)
  const state = React.useSyncExternalStore(controller.subscribe, controller.getState)
  const open = occurrence !== null && state.occurrence === occurrence.id

  // A hidden conversation (another embedded tab selected, or a docked sidebar
  // collapsed with `visibility: hidden` after its slide) must not leave a
  // floating bar behind. Floating sidebar panes stay visible and keep theirs.
  React.useEffect(() => {
    if (occurrence === null) return
    const root = occurrence.scrollRoot
    const panel = root.closest('[data-sidebar-right-panel]')
    let wasVisible = false
    const check = (): void => {
      const visible = isElementVisible(root)
      if (visible) wasVisible = true
      else if (wasVisible) controller.close(occurrence.id)
    }
    let resize: ResizeObserver | undefined
    let observer: MutationObserver | undefined
    if (typeof ResizeObserver !== 'undefined') {
      resize = new ResizeObserver(check)
      resize.observe(root)
    }
    if (panel !== null) {
      observer = new MutationObserver(check)
      observer.observe(panel, {
        attributes: true,
        attributeFilter: [
          'data-sidebar-right-open', 'data-sidebar-right-opening', 'aria-hidden', 'hidden', 'style', 'class',
        ],
      })
      // A collapsing docked host keeps `visibility: visible` during its slide
      // transition; re-check once the transition settles.
      panel.addEventListener('transitionend', check, true)
    }
    check()
    return () => {
      resize?.disconnect()
      observer?.disconnect()
      panel?.removeEventListener('transitionend', check, true)
    }
  }, [controller, occurrence])

  return (
    <>
      <span ref={marker} data-chat-search-host="" hidden />
      {open && occurrence !== null && (
        <Portal>
          <FindBar
            request={state.request}
            seed={state.seed}
            selection={state.selection}
            scrollRoot={occurrence.scrollRoot}
            onClose={() => { controller.close(occurrence.id) }}
            t={t}
          />
        </Portal>
      )}
    </>
  )
}
