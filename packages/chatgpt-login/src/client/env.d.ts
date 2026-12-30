/**
 * Type-level declarations for this bundle.
 *
 * The namespace merge is what makes the dictionary keys a compile-time contract:
 * `LocaleDictOf<'chatgpt-login'>` then requires exactly these keys in every
 * language, and the registered `t` seat accepts no other key.
 */

/** Every key this plugin's own UI copy uses. */
export type ChatGptLoginLocaleKey =
  | 'title'
  | 'description'
  | 'signedInHint'
  | 'checking'
  | 'stateError'
  | 'retry'
  | 'statusSignedIn'
  | 'statusSignedOut'
  | 'statusSigningIn'
  | 'signIn'
  | 'signOut'
  | 'signOutQuestion'
  | 'signOutNote'
  | 'signOutConfirm'
  | 'signOutKeep'
  | 'signInCancelled'
  | 'signInFailed'
  | 'signInTimedOut'
  | 'signInDone'
  | 'expires'
  | 'signedOutHint'
  | 'providerMissing'
  | 'flowMissing'
  | 'alreadyInFlight'
  | 'requestFailed'
  | 'actionFailed'
  | 'chooseMethod'
  | 'methodBrowser'
  | 'methodDevice'
  | 'openAuthPage'
  | 'copyLink'
  | 'copied'
  | 'copyFailed'
  | 'waitBrowser'
  | 'waitDevice'
  | 'pastePrompt'
  | 'promptPlaceholder'
  | 'submit'
  | 'cancelSignIn'
  | 'working'
  | 'fallbackHint'
  | 'usageTitle'
  | 'usageLoading'
  | 'usageError'
  | 'usageReauth'
  | 'usageRateLimited'
  | 'usageUnavailable'
  | 'usageNoData'
  | 'usageLimitReached'
  | 'usageFiveHour'
  | 'usageWeekly'
  | 'usageWindow'
  | 'usageRemaining'
  | 'usageResets'
  | 'usageBadgeLabel'
  | 'usageBadgeError'
  | 'usageBadgeEmpty'
  | 'usageShortFiveHour'
  | 'usageShortWeekly'
  | 'usageShortWindow'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** The ChatGPT Plus account panel's copy. */
    'chatgpt-login': ChatGptLoginLocaleKey
  }
}
