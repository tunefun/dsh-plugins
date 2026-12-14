/**
 * Host entry point.
 *
 * A directory install resolves to `<package>/index.js`, so this file exists to forward to
 * the built module; the source lives in `src/index.ts` and `pnpm run build` writes
 * `lib/index.js`. Nothing else should import this shim.
 */
export { Config, apply } from './lib/index.js'
