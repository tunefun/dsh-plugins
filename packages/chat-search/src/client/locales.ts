import type {} from '@deepseek-ai/dsh-client-ui-slots/client'

export const NS = 'tunefunChatSearch' as const

export type LocaleKey =
  | 'open'
  | 'placeholder'
  | 'previous'
  | 'next'
  | 'close'
  | 'noMatches'
  | 'shortcutFind'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    tunefunChatSearch: LocaleKey
  }
}

export const dictionaries = {
  zh: {
    open: '在对话中查找',
    placeholder: '查找对话内容',
    previous: '上一个匹配',
    next: '下一个匹配',
    close: '关闭查找',
    noMatches: '无匹配',
    shortcutFind: '在对话中查找',
  },
  en: {
    open: 'Find in conversation',
    placeholder: 'Find in conversation',
    previous: 'Previous match',
    next: 'Next match',
    close: 'Close find',
    noMatches: 'No matches',
    shortcutFind: 'Find in conversation',
  },
} satisfies Record<'zh' | 'en', Record<LocaleKey, string>>
