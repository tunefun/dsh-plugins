/** Resolve which conversation occurrence owns a focused element. */
import type { SearchController } from './controller'

/**
 * Whether a conversation content element is currently visible on screen.
 * Docked sidebar content stays mounted while collapsed and is hidden with
 * `visibility: hidden` after a slide transition, so size alone is not enough.
 * @param element - candidate element.
 * @returns true when connected, sized, and not hidden by CSS.
 */
export function isElementVisible(element: Element): boolean {
  if (!element.isConnected) return false
  const rect = element.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return false
  const view = element.ownerDocument.defaultView
  if (view !== null) {
    const style = view.getComputedStyle(element)
    if (style.visibility === 'hidden' || style.visibility === 'collapse' || style.display === 'none') return false
  }
  return true
}

/** A conversation can host the bar only while its composer dock host marker is mounted. */
function hasHost(content: Element): boolean {
  return content.querySelector('[data-chat-search-host]') !== null
}

/** The resolved conversation occurrence and the content element that owns it. */
export interface ResolvedOccurrence {
  readonly occurrence: number
  /** Owning conversation content element, or null when focus is inside the find bar. */
  readonly content: Element | null
}

/**
 * Text currently selected inside one conversation content element, normalized
 * for a single-line query input. Selections outside that conversation (or
 * collapsed selections) yield null.
 * @param content - owning conversation content element.
 * @returns the normalized selected text, or null when nothing usable is selected.
 */
export function selectedRangeIn(content: Element): Range | null {
  const selection = content.ownerDocument.getSelection()
  if (selection === null || selection.rangeCount === 0 || selection.isCollapsed) return null
  const range = selection.getRangeAt(0)
  if (!content.contains(range.commonAncestorContainer)) return null
  if (selection.toString().trim() === '') return null
  return range.cloneRange()
}

/**
 * Text currently selected inside one conversation content element, normalized
 * for a single-line query input. Selections outside that conversation (or
 * collapsed selections) yield null.
 * @param content - owning conversation content element.
 * @returns the normalized selected text, or null when nothing usable is selected.
 */
export function selectedTextIn(content: Element): string | null {
  const selection = content.ownerDocument.getSelection()
  if (selection === null || selection.rangeCount === 0 || selection.isCollapsed) return null
  const range = selection.getRangeAt(0)
  if (!content.contains(range.commonAncestorContainer)) return null
  const text = selection.toString().replace(/\s+/gu, ' ').trim()
  return text === '' ? null : text
}

/**
 * Resolve the conversation occurrence that owns the focused element: the main
 * conversation, an embedded side conversation, the open find bar itself, or
 * the last focused conversation (then main) when focus rests on the document
 * body, such as after clicking a non-focusable part of a read-only side chat.
 * Conversations without a mounted find-bar host (for example a blank hero
 * session with no composer dock) are left to the browser.
 * @param target - focused element from the shortcut service.
 * @param controller - find-bar open state and occurrence ids.
 * @param lastContent - most recently focused conversation content element.
 * @returns the occurrence and its content element, or null when the focus belongs elsewhere.
 */
export function resolveOccurrence(
  target: Element,
  controller: SearchController,
  lastContent: () => Element | null,
): ResolvedOccurrence | null {
  const doc = target.ownerDocument
  if (target.closest('[data-chat-search-bar]')) {
    const occurrence = controller.getState().occurrence
    return occurrence === null ? null : { occurrence, content: null }
  }
  const content = target.closest<HTMLElement>('[data-conversation-content]')
  if (content !== null) {
    return hasHost(content) ? { occurrence: controller.occurrenceOf(content), content } : null
  }
  const sidebarChat = target.closest('[data-sidebar-chat]')
  const embedded = sidebarChat?.querySelector<HTMLElement>(
    '[data-conversation-content][data-conversation-variant="embedded"]',
  )
  if (embedded !== undefined && embedded !== null) {
    return hasHost(embedded) ? { occurrence: controller.occurrenceOf(embedded), content: embedded } : null
  }
  // Focus on the sidebar chrome (tab title, pane header) still addresses the
  // visible embedded conversation in that pane.
  const pane = target.closest('[data-dockkit-pane]') ?? target.closest('[data-sidebar-right-panel]')
  if (pane !== null) {
    const visible = Array.from(
      pane.querySelectorAll<HTMLElement>('[data-conversation-content][data-conversation-variant="embedded"]'),
    ).find(content => isElementVisible(content) && hasHost(content))
    if (visible !== undefined) return { occurrence: controller.occurrenceOf(visible), content: visible }
  }
  const panel = target.closest('[data-phase]')
  const main = panel?.querySelector<HTMLElement>(
    '[data-conversation-content][data-conversation-variant="main"]',
  )
  if (main !== undefined && main !== null) {
    return hasHost(main) ? { occurrence: controller.occurrenceOf(main), content: main } : null
  }
  if (target === doc.body || target === doc.documentElement) {
    const last = lastContent()
    if (last !== null && isElementVisible(last) && hasHost(last)) {
      return { occurrence: controller.occurrenceOf(last), content: last }
    }
    const fallback = doc.querySelector<HTMLElement>(
      '[data-conversation-content][data-conversation-variant="main"]',
    )
    if (fallback !== null) {
      return hasHost(fallback) ? { occurrence: controller.occurrenceOf(fallback), content: fallback } : null
    }
  }
  return null
}
