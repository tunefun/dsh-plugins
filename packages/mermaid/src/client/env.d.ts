/**
 * Type-level declarations for this bundle.
 *
 * The namespace merge is what makes the dictionary keys a compile-time contract:
 * `LocaleDictOf<'dsh-mermaid'>` then requires exactly these keys in every
 * language, and the registered `t` seat accepts no other key.
 */

/** Every key this plugin's own UI copy uses. */
export type MermaidLocaleKey =
  | 'copy'
  | 'copied'
  | 'copyFailed'
  | 'copySvg'
  | 'copyImage'
  | 'copyAs'
  | 'saveAs'
  | 'saveSvg'
  | 'savePng'
  | 'saveSource'
  | 'rendering'
  | 'diagram'
  | 'zoomIn'
  | 'zoomOut'
  | 'zoomHint'
  | 'fit'
  | 'expand'
  | 'close'
  | 'overview'
  | 'crashed'
  | 'failed'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    'dsh-mermaid': MermaidLocaleKey
  }
}
