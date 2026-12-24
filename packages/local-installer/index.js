/**
 * Host entry point.
 *
 * DSH resolves the package's "." export to this shim. The TypeScript source
 * lives in src/; `pnpm run build` emits the Host bundle to lib/index.js, which
 * this file forwards to. The browser half is built separately to lib/client.js.
 */
export { apply, inject } from './lib/index.js'
