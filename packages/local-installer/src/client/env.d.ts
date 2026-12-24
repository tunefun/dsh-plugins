import type { LocaleKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** The Local install tab's copy. */
    'tunefun.localInstaller': LocaleKey
  }
}
