/**
 * The class map lightningcss emits for a CSS module: local class name to its
 * hashed, stylesheet-scoped name.
 */
declare module '*.module.css' {
  const classes: Readonly<Record<string, string>>
  export default classes
}

/** The inlined stylesheet, injected by `build.mjs` ahead of the bundle body. */
declare const __PROVIDER_METADATA_CSS__: string
