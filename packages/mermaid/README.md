# Mermaid diagrams

English | [中文](README.zh.md)

A DeepSeek Harness plugin that renders ```` ```mermaid ```` fenced code blocks in
chat replies as diagrams.

## What it does

The chat renders each fenced code block through the
`conversation.chat.markdown.fence` slot, keyed by the fence language. This
plugin registers one layer under the `mermaid` key that replaces the plain code
block with an SVG rendered by [Mermaid](https://mermaid.js.org/) 11:

- Flowcharts, sequence, class, state, entity-relationship, gantt, pie, journey,
  quadrant, requirement, git-graph, C4, timeline, and mindmap diagrams.
- Diagram colors come from the host theme tokens, so a diagram follows the
  light or dark palette, and a palette switch re-renders mounted diagrams.
- The surrounding card copies the shipped code block: the same block radius,
  banner strip, and 16 px inset, with a `Mermaid` label and a `Copy source`
  action. The card shows `Rendering diagram…` while the Mermaid chunk loads.
- A `Copy` dropdown offers the source, `Copy SVG` (the markup, serialized as
  well-formed XML) and `Copy image` (a PNG raster up to 2× its natural size, at
  most 4096 px, on the clipboard). A `Save as` dropdown downloads the source, SVG,
  or PNG file. Both sit in the card and the full-screen viewer; copy reports
  copied/failed.
- The banner carries zoom controls (`− 100% +`) and a full-screen icon (title
  `Full screen`). The percentage is a button that resets to 100 % (title `Fit`), so the row never
  changes width when zooming. Steps run from 25 % (shrink) to 300 %
  (enlarge) and scale the vector artwork in place; a zoomed view scrolls inside
  the card and caps at 70 % of the viewport height. `Ctrl`/`Cmd` + wheel zooms
  over the diagram; a plain wheel still scrolls the conversation.
- `Full screen` opens the same diagram in the host's overlay layer: a masked
  dialog that fills the window (only the host's own dialog inset is left), with
  the same zoom controls, `Ctrl`/`Cmd` + wheel zoom, drag with the mouse to pan,
  `+`/`-`/`0` for zoom in, out, and reset, and `Escape` or a click on the mask to
  close. Focus returns to the fence afterwards. When the diagram overflows the
  window, an overview thumbnail in the bottom-right corner frames the visible
  part; click or drag it to move the view there.
- Both surfaces open at the diagram's natural width — the size Mermaid lays out
  for its type scale — and only shrink to the available width when that is
  wider (the message column for the card, the window for the viewer). Both
  start at 100 %; a percentage is relative to that default size. Diagram text
  uses the conversation's text size (`--dsh-content-font-size`).
- While a reply is still streaming the fence keeps showing its source, because a
  half-written diagram body is not parseable. Empty fences do the same.
- A block Mermaid cannot parse shows a localized error line above its source,
  followed by Mermaid's own parser message (the parse error and its code frame)
  in the code font, capped in height and scrollable. The source block stays
  below it, so the block can be fixed in place.
- A palette switch recolors mounted diagrams in place: the previous SVG stays
  visible until the new one is ready.

Only the `mermaid` fence language is claimed. Other fences, file previews, and
the Markdown editor are untouched.

- The Host half registers one `ui:mermaid` prompt section, so the model knows this
  client renders diagrams at all: it names the fence language that renders, the
  cases a diagram is worth writing, and that the drawing should fit a chat column.
  It sits in the reusable-instruction band — order `9500`, after
  `DELIVERABLE_FILE_REFERENCES` and before the local-facts sections — and is about
  330 characters. Without it the model has no way to know, and writes prose where
  a diagram would be clearer.

## Limits

- Rendering is local: Mermaid is bundled in the plugin's lazy client chunk, so a
  diagram makes no network request and works offline.
- The diagram is static vector artwork: nodes are not links and nothing reacts
  to a click inside the drawing.
- Zoom levels are relative to the fitted-or-natural width, so 100 % is "as large
  as it fits", not a browser zoom equivalent.
- The viewer keeps the host dialog's 24 px inset, so "full screen" means the
  window minus that inset rather than a borderless takeover.
- Wheel zoom needs `Ctrl`/`Cmd`, because a plain wheel over a card must keep
  scrolling the conversation.
- Diagram rendering is serialized one at a time, so a reply with many diagrams
  draws them in sequence.
- Mermaid's own `maxTextSize` guard leaves a very large fence as a code block
  instead of a diagram.
- Fence `meta` (the rest of the info string) is ignored.
- The plugin renders through the web client only; Headless and SDK sessions
  never render chat UI.
- The prompt section is Host-side and unconditional: a profile that installs this
  bundle without a web client would still tell the model that diagrams render.
  Disabling the bundle removes both halves.

## Install

### From an archive (recommended)

1. Get `dist/tunefun-dsh-mermaid-<version>.tgz` — run `pnpm run build && pnpm run pack`,
   or take the archive already in `dist/`.
2. Open **Plugins** in the web GUI, choose **Add plugin**, and paste the archive's
   absolute path. A path ending in `.tar.gz` or `.tgz` is installed as a tarball;
   `dsh plugin --profile <name> add file:<path>` does the same from a CLI.
3. Enable the bundle, then hard-reload the page (Ctrl+R / Cmd+R).

A tarball install is a copy, not a link: rebuilding this checkout does not change
it. To upgrade, install the next archive.

### From this checkout (development)

Point **Add plugin** at this directory: the install links the checkout, so the
`pnpm run build` output is used as-is and a Loader restart picks up a new build.
A fresh clone has no `lib/` (built bundles are not tracked), so run `pnpm install`
and `pnpm run build` first.

A link install carries a trap for the *next* install: replacing it with an archive
fails while the link exists. See
[Installing an archive after a linked install](#installing-an-archive-after-a-linked-install).

## Build

```sh
pnpm install
pnpm run check   # tsc --noEmit against the host's published declarations
pnpm run build
```

`build.mjs` emits two artifacts through esbuild:

| Artifact | Role |
|---|---|
| `lib/client.js` | The plugin entry: registers the fence layer, and installs its compiled stylesheet as the factory body starts. Small, evaluated at boot. |
| `lib/client.mermaid.js` | The lazy chunk carrying Mermaid, fetched through `require.async('./client.mermaid.js')` on the first diagram. |

Both are wrapped in the `window.__ModuleLoader__.load({ id, factory })` form the
web shell's client module system registers, and both require `react` from the
shell's shared module table instead of bundling it.

### Types

Client sources are TypeScript (`src/client/*.ts`), and `pnpm run check`
(`tsc --noEmit`) checks them against the host's own published declarations,
pinned to the running release — `@deepseek-ai/dsh-client-ui-slots`,
`-ui-chat`, `-ui-layout`, `-ui-renderer`, `-ui-theme`, `-client-locale`,
`-ui-primitives`, and `-package-manifest` at `0.2.2-rc.5`.

Those packages are imported with `import type` only: the plugin never loads a
Harness client package at runtime, so they contribute contracts — slot props,
the `t` key union, the theme snapshot — and no code. They also supply the
`ctx.slots` / `ctx.theme` / `ctx.locale` service types, which is why the
registrations in this bundle are checked against the real slot contract instead
of a hand-written guess.

Bumping those pinned versions is how a DSH upgrade surfaces a broken contract:
raise them together with the host, run `pnpm run check`, and the compiler names
every prop, key, or service that moved.

The package is `"type": "module"`, so a `.ts` source is an ES module; esbuild
emits the CommonJS body the loader wrapper expects, which leaves a free
`require.async` reference resolving to the shell's factory `require`.

### Styles

Styles are authored the way the built-in client packages author them: as a CSS
module (`src/client/index.module.css`), compiled by **lightningcss** with
`cssModules.pattern = '[hash]_[local]'`, so every class in the bundle is scoped
under a six-character hash and cannot collide with the host or another plugin.

Each compiled sheet becomes two things in the artifact:

- the **class map** the component imports (`styles.viewerPanel`), verified by the
  build — a `styles.<name>` the stylesheet does not define fails the build
  instead of passing `undefined` as a class name;
- an **idempotent install** at the top of the factory body, byte-for-byte the
  shape a built-in bundle emits:

```js
if (typeof document !== 'undefined' && document.querySelector('style[data-plugin-css=' + JSON.stringify(id) + ']') === null) {
  const tag = document.createElement('style')
  tag.setAttribute('data-plugin', '@tunefun/dsh-mermaid')
  tag.setAttribute('data-plugin-css', '@tunefun/dsh-mermaid/index.module.css')
  tag.textContent = css
  document.head.appendChild(tag)
}
```

That is the loader's contract: it claims `<style data-plugin>` tags created while
the factory materializes and removes them when the entry unloads or reloads
through HMR. The plugin therefore installs no styles from `apply` and writes no
DOM of its own — the tag id is `<package>/<sheet>`, exactly like the shipped
plugins.

### Updating a linked installation

A local directory installation links this checkout, so a rebuild changes the
files in place — but the open page keeps the client module generation it booted
with. After `pnpm run build`:

1. Restart the plugin's Loader row (**Plugins** → toggle it off and on) so the
   Host re-reads the artifacts and publishes a new revision.
2. Hard-reload the page (Ctrl+R / Cmd+R), so it boots the current graph.

Skipping step 2 leaves the new build unused while everything looks correct on
the Host side.

## Package

`pnpm run build && pnpm run pack` writes `dist/tunefun-dsh-mermaid-<version>.tgz`: a
gzipped POSIX tar in the `npm pack` layout (`package/…`) holding exactly the
manifest's `files` list plus `package.json` — no sources, no `node_modules`, no
build tooling. Packing is reproducible (sorted entries, zeroed ownership and
timestamps), so the same build packs to the same bytes, and the command prints
the archive's SHA-256 to check.

Install the archive through **Plugins** → **Add plugin** with its absolute path:
the plugin manager reads a path ending in `.tar.gz` or `.tgz` as a tarball, and
`dsh plugin --profile <name> add file:<path>` does the same from a CLI. An HTTPS
tarball URL is accepted too.

A tarball install is a copy, not a link, so a rebuild of this checkout never
reaches the installed plugin: rebuild, repack, and install the next archive.

### Installing an archive after a linked install

Replacing a directory install with an archive fails while the old link is still
in the profile. pnpm imports the linked directory as the package, finds this
checkout's own `node_modules` inside it, and recreates those entries as symlinks
— which Windows refuses across volumes or without the symlink privilege:

```text
[ERR_PNPM_EPERM] [importPackage ...\node_modules\@tunefun\dsh-mermaid]
  EPERM: operation not permitted, symlink '<checkout>\node_modules\.pnpm\esbuild@...\node_modules\esbuild'
  -> '...\node_modules\@tunefun\dsh-mermaid_tmp_...\node_modules\esbuild'
```

The checkout existing on disk is part of the symptom: remove it and the dangling
link is replaced silently instead of imported. Fix it in three steps:

1. **Plugins** → the bundle → remove.
2. Delete the leftover link:

   ```powershell
   pwsh -File tools/remove-stale-install.ps1
   ```

   The script unlinks a junction without following it, so the checkout keeps
   every file. Without PowerShell, the equivalent one-liner is
   `cmd /c rmdir "%USERPROFILE%\.dsh\profiles\desktop\node_modules\@tunefun\dsh-mermaid"`;
   if `rmdir` answers "directory is not empty", that entry is a copied install
   rather than a link — rerun the script with `-Force`.
3. Install the archive again and hard-reload the page.

## Layout

| Path | Role |
|---|---|
| `index.js` | Host half: registers the `ui:mermaid` prompt section that tells the model diagrams render. |
| `cordis.patch.yml` | Inserts the `dsh-mermaid` Loader entry. |
| `src/client/index.ts` | Fence layer registration, the diagram card, and the `shell.overlay` viewer. |
| `src/client/palette.ts` | Reads the diagram palette from the live theme tokens. |
| `src/client/mermaid.ts` | Lazy chunk: Mermaid initialization and serialized `render`. |
| `src/client/index.module.css` | Card and viewer styles: a CSS module whose class names the build hashes. |
| `src/client/css.d.ts` | The class-map type of a `*.module.css` import. |
| `src/client/locales.ts` | The plugin's own UI copy in English and Chinese. |
| `src/client/env.d.ts` | Locale namespace merge, so dictionary keys are a compile-time contract. |
| `src/client/globals.d.ts` | The shell's `require.async`, the one ambient the bundle needs. |
| `tsconfig.json` | Strict, `noEmit` type checking for `src/`. |
| `build.mjs` | esbuild build that emits `lib/client.js` and `lib/client.mermaid.js`. |
| `pack.mjs` | Reproducible `.tgz` (gzip tar) packaging for plugin-manager installs. |
| `tools/remove-stale-install.ps1` | Unlinks a leftover directory install so an archive can be installed. |
| `locale/*.json` | Plugin Manager title, description, and detail document. |
| `docs/*` · `icon.svg` | Detail-page image and the plugin icon. |
