/**
 * Host entry point.
 *
 * DSH resolves the package's "." export to this shim. The TypeScript source
 * lives in src/; `pnpm run build` emits the Host bundle to lib/index.js, which
 * this file forwards to.
 */
export { apply, inject, name } from './lib/index.js'
