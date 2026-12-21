/**
 * Host entry point.
 *
 * A directory install resolves to `<package>/index.js`; this shim forwards to
 * the built module. The source lives in `src/` and `pnpm run build` writes
 * `lib/index.js`.
 */
export { apply, inject } from './lib/index.js'
