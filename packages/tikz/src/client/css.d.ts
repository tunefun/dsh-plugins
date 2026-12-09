/**
 * The build inlines a stylesheet import as text (esbuild's `text` loader), so a CSS
 * module has a string default export and no other shape.
 */
declare module '*.css' {
  const text: string
  export default text
}
