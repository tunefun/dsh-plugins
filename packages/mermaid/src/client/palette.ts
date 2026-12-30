/**
 * Read the diagram palette from the host's live theme.
 *
 * Mermaid needs concrete colors, not `var(...)` references, so every token is
 * resolved through computed styles at render time; the caller re-renders when
 * the theme revision changes, which refreshes the resolved values.
 */

/** Mermaid `themeVariables` values: every color is a resolved CSS color string. */
export type ThemeVariables = Readonly<Record<string, string | boolean>>

/** One render's palette input. */
export interface DiagramPalette {
  /** Whether the active palette is dark, which Mermaid uses for derived colors. */
  readonly dark: boolean
  /** Resolved `themeVariables` for the Mermaid `base` theme. */
  readonly variables: ThemeVariables
}

/** Read one custom property from the document body, or the fallback when unset. */
function readToken(styles: CSSStyleDeclaration, name: string, fallback: string): string {
  const value = styles.getPropertyValue(name).trim()
  return value === '' ? fallback : value
}

/**
 * Build the Mermaid theme variables for the palette in effect right now.
 * @returns the dark flag and the resolved theme variables.
 */
export function readPalette(): DiagramPalette {
  const styles = getComputedStyle(document.body)
  const dark = document.body.hasAttribute('data-ds-dark-theme')
  const page = readToken(styles, '--dsw-alias-bg-base', dark ? '#14161a' : '#ffffff')
  const surface = readToken(styles, '--dsw-alias-markdown-code-block', dark ? '#1c1f25' : '#f6f7f9')
  const raised = readToken(styles, '--dsw-alias-bg-layer-1', dark ? '#21252c' : '#ffffff')
  const label = readToken(styles, '--dsw-alias-label-primary', dark ? '#e8eaed' : '#1b1e23')
  const labelMuted = readToken(styles, '--dsw-alias-label-secondary', dark ? '#a6adb8' : '#5b6270')
  // Node strokes need more contrast than a hairline; the selected-state border is
  // the same mid neutral in both palettes and stays visible on either surface.
  const border = readToken(styles, '--dsw-alias-border-selected', '#adb2b8')
  const brand = readToken(styles, '--dsw-alias-state-business-primary', '#4176e6')
  const onBrand = readToken(styles, '--dsw-alias-label-on-color', '#ffffff')
  const fontFamily = readToken(styles, '--dsw-font-family', 'system-ui, sans-serif')
  // Follow the conversation's text size (the user's font-size setting): Mermaid's
  // labels then read at the same size as the message they sit in. The token
  // defaults to 14px in DSH (see --dsh-content-font-delta).
  const fontSize = readToken(styles, '--dsh-content-font-size', '14px')
  return {
    dark,
    variables: {
      darkMode: dark,
      background: page,
      fontFamily,
      fontSize,
      primaryColor: raised,
      primaryTextColor: label,
      primaryBorderColor: border,
      secondaryColor: surface,
      tertiaryColor: page,
      mainBkg: raised,
      nodeBorder: border,
      nodeTextColor: label,
      titleColor: label,
      clusterBkg: surface,
      clusterBorder: border,
      lineColor: labelMuted,
      textColor: label,
      edgeLabelBackground: page,
      noteBkgColor: raised,
      noteTextColor: label,
      noteBorderColor: border,
      actorBkg: raised,
      actorBorder: border,
      actorTextColor: label,
      actorLineColor: labelMuted,
      signalColor: labelMuted,
      signalTextColor: label,
      labelBoxBkgColor: raised,
      labelBoxBorderColor: border,
      labelTextColor: label,
      loopTextColor: label,
      activationBkgColor: surface,
      activationBorderColor: border,
      sequenceNumberColor: page,
      sectionBkgColor: surface,
      altSectionBkgColor: page,
      sectionBkgColor2: surface,
      taskBkgColor: brand,
      taskTextColor: onBrand,
      taskTextDarkColor: label,
      taskTextOutsideColor: label,
      taskBorderColor: border,
      gridColor: border,
      todayLineColor: brand,
    },
  }
}
