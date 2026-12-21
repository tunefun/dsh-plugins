/**
 * Host entry point.
 *
 * A directory or tarball install resolves this package's `"."` export to this
 * file. The TypeScript source lives in `src/`; `npm run build` emits the
 * compiled Host module to `lib/index.js`, which this shim forwards to. The
 * same pattern is used by the other TypeScript packages in this repository.
 */
export { apply, inject } from './lib/index.js'
