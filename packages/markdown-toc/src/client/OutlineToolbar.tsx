export const outlineToolbarCss = `
  .toc-tools{position:absolute;z-index:5;top:8px;right:12px;display:flex;flex-direction:row;align-items:center;gap:2px;opacity:0;pointer-events:none;transition:opacity .12s}
  .toc-outline:hover>.toc-tools,.toc-outline:focus-within>.toc-tools{opacity:1;pointer-events:auto}
  .toc-tools button{display:inline-grid;place-items:center;width:22px;height:22px;padding:0;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:18px;line-height:1;cursor:pointer}
  .toc-tools button:is(:hover,:focus-visible){color:var(--dsw-alias-label-primary)}
  .toc-tools button:focus-visible{outline:2px solid var(--dsw-alias-brand-primary)}
  .toc-tools button.toc-side-toggle[aria-pressed="true"]{color:var(--dsw-alias-brand-primary)}
  @media (hover:none){.toc-tools{opacity:1;pointer-events:auto}}
`
