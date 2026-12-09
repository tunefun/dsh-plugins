/**
 * The build treats `*.module.css` as CSS Modules: the default export is the map from the
 * local class names written here to the hashed names in the bundle, and the stylesheet text
 * itself reaches the module through `__TIKZ_CSS__`, which `build.mjs` injects into the
 * bundle so a plugin stays one artifact.
 */
declare module '*.module.css' {
  const classes: Record<string, string>
  export default classes
}

/** The inlined stylesheet, injected by `build.mjs` ahead of the bundle body. */
declare const __TIKZ_CSS__: string
