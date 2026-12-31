/**
 * Type-level declarations for the browser half.
 *
 * The namespace merge is what makes this plugin's dictionary keys a compile-time contract:
 * `LocaleDictOf<'tikz'>` then requires exactly these keys in every language, and the
 * registered `t` seat accepts no other key.
 */

/** Every key this plugin's own UI copy uses. */
export type TikzLocaleKey =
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
  | 'failed'
  | 'unavailable'
  | 'configUnavailable'
  | 'configEngine'
  | 'engineHint'
  | 'engineAuto'
  | 'engineWasm'
  | 'engineXelatex'
  | 'configTexBinDir'
  | 'texBinDirHint'
  | 'texBinDirPlaceholder'
  | 'configCjkPreamble'
  | 'cjkPreambleHint'
  | 'configLocalPackages'
  | 'localPackagesHint'
  | 'configTimeout'
  | 'timeoutHint'
  | 'timeoutInvalid'
  | 'save'
  | 'saving'
  | 'saved'
  | 'saveFailed'
  | 'detected'
  | 'notDetected'
  | 'detectCached'
  | 'readOnly'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    tikz: TikzLocaleKey
  }
}
