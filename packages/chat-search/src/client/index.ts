import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { ShortcutCatalogEntry, ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import { SearchHost } from './SearchHost'
import { createSearchController } from './controller'
import type { SearchController } from './controller'
import { NS, dictionaries } from './locales'
import { resolveOccurrence, selectedRangeIn, selectedTextIn } from './resolve'

/** Required browser services: the slot registry and the locale registry. */
export const inject = ['slots', 'locale']

const FIND = { code: 'KeyF', modifiers: ['primary'] } as const

/**
 * Register the headless find-bar host inside every conversation and the
 * contextual Find in replies shortcut. No search button is contributed.
 * @param ctx - client root context.
 */
export function apply(ctx: Context): void {
  const controller = createSearchController()
  let lastContent: HTMLElement | null = null

  // Remember which conversation the user last pointed at, so Mod+F after a
  // click that blurs focus to the body still addresses a visible side chat.
  ctx.effect(() => {
    if (typeof document === 'undefined') return () => {}
    const remember = (event: Event): void => {
      const target = event.target
      if (!(target instanceof Element)) return
      const content = target.closest<HTMLElement>('[data-conversation-content]')
      if (content !== null) lastContent = content
    }
    document.addEventListener('pointerdown', remember, true)
    document.addEventListener('focusin', remember, true)
    return () => {
      document.removeEventListener('pointerdown', remember, true)
      document.removeEventListener('focusin', remember, true)
      lastContent = null
    }
  }, 'chat-search: last conversation')

  ctx.effect(() => {
    const disposeLocale = ctx.locale.register(NS, dictionaries)
    // Every conversation occurrence (main and embedded) renders this dock. The
    // entry stays layout-neutral and only hosts the find bar opened by Mod+F.
    const disposeHost = ctx.slots.inject('conversation.composer.dock', () =>
      ctx.slots.register({
        name: 'conversation.composer.dock',
        id: 'tunefun-chat-search',
        locale: NS,
        inject: () => ({ controller }),
      }, SearchHost))
    return () => {
      disposeHost()
      disposeLocale()
    }
  }, 'chat-search: host')

  ctx.inject(['shortcuts'], (scope) => {
    const t = scope.locale.bind(NS)
    const primary = scope.shortcuts.platform === 'macos' ? 'meta' : 'control'
    // Shared with the input observer: false while a user-saved editable binding
    // claims Mod+F, so this plugin yields to that command everywhere.
    let reserved = false

    scope.effect(() => {
      const { binding, keys } = scope.shortcuts.describeBinding(FIND)
      if (binding === null) return () => {}
      const overlapsFind = (entry: ShortcutCatalogEntry): boolean =>
        entry.modified && entry.issue === null && entry.binding !== null
        && entry.binding.modifiers.length === 1 && entry.binding.modifiers[0] === primary
        && (entry.binding.code === 'KeyF' || entry.binding.secondCode === 'KeyF')
      let release: (() => void) | undefined
      const sync = (): void => {
        if (scope.shortcuts.catalog.getSnapshot().some(overlapsFind)) {
          reserved = false
          release?.()
          release = undefined
          return
        }
        if (reserved) return
        reserved = true
        release = scope.shortcuts.registerFixed({
          id: 'chatSearch.find' as ShortcutCommandId,
          label: () => t('shortcutFind'),
          keys,
          bindings: [FIND],
          group: 'application',
        })
      }
      sync()
      const unsubscribe = scope.shortcuts.catalog.subscribe(sync)
      return () => {
        unsubscribe()
        reserved = false
        release?.()
        release = undefined
      }
    }, 'chat-search: shortcut row')

    scope.effect(() => scope.shortcuts.observeFixedInput((input) => {
      if (input.type === 'reset') return
      const { gesture, context } = input
      if (gesture.composing || gesture.defaultPrevented || gesture.repeat || gesture.secondCode !== undefined) return
      if (!reserved) return
      if (context.modal !== null || context.target === null) return
      const other = primary === 'meta' ? 'control' : 'meta'
      if (gesture.code !== 'KeyF' || !gesture[primary] || gesture.alt || gesture.shift || gesture[other]) return
      const target = context.target
      // A code viewer owns Mod+F inside its editor.
      if (target.closest('.cm-editor')) return
      const resolved = resolveOccurrence(target, controller, () => lastContent)
      if (resolved === null) return
      const seed = resolved.content === null ? null : selectedTextIn(resolved.content)
      const selection = resolved.content === null ? null : selectedRangeIn(resolved.content)
      input.consume()
      controller.open(resolved.occurrence, seed, selection)
    }), 'chat-search: shortcut')
  })
}
