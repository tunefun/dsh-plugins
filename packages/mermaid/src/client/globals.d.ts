/**
 * The web shell's module-table `require`, handed to a client bundle's factory by
 * `window.__ModuleLoader__.load({ id, factory })`.
 *
 * Only the asynchronous chunk operation is declared: the plugin requests the
 * Mermaid chunk through it, while the synchronous lookups it makes (react) are
 * build-time externals that this ambient declaration deliberately does not model.
 */
declare const require: {
  /**
   * Fetch and materialize one package-local chunk.
   * @param specifier - relative chunk specifier, such as `'./client.mermaid.js'`.
   * @returns the chunk's exports.
   */
  async(specifier: string): Promise<unknown>
}

/**
 * Temporary install diagnostic, read from the browser console as
 * `__dshMermaid()`. Removed once the layer is confirmed on screen.
 */
declare var __dshMermaid: (() => Record<string, unknown>) | undefined
