/**
 * The class map lightningcss emits for a CSS module: local class name to its
 * hashed, stylesheet-scoped name.
 */
declare module '*.module.css' {
  const classes: Readonly<Record<string, string>>
  export default classes
}
