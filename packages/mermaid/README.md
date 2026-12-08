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
- The banner carries zoom controls (`− 100% +`, then `Fit` once enlarged) and a
  `Full screen` action. A diagram is fitted to the message width by default;
  steps up to 300 % scale the vector artwork in place, and a zoomed view scrolls
  inside the card and caps at 70 % of the viewport height. `Ctrl`/`Cmd` + wheel
  zooms over the diagram; a plain wheel still scrolls the conversation.
- `Full screen` opens the same diagram in the host's overlay layer: a masked
  dialog that fills the window (only the host's own dialog inset is left), with
  the same zoom controls, `Ctrl`/`Cmd` + wheel zoom, drag with the mouse to pan,
  `+`/`-`/`0` for zoom in, out, and reset, and `Escape` or a click on the mask to
  close. Focus returns to the fence afterwards.
- Scale starts from the smaller of the fitted width and the diagram's natural
  width in the card, so a small diagram is never blown up to fill the message.
  The viewer uses the window instead, bounded at three times the diagram's
  natural size so a two-node diagram cannot fill a wide screen.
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

## Install

1. Open **Plugins** in the web GUI and choose **Add plugin**.
2. Point it at this directory (a local directory installation links the
   checkout, so `pnpm run build` output is used as-is). A fresh clone has no
   `lib/` — the built bundles are not tracked — so run `pnpm install` and
   `pnpm run build` first, or install an archive from `dist/`.
3. Enable the bundle, then open a session and send a reply containing a
   ```` ```mermaid ```` block.

## Build

```sh
pnpm install
pnpm run build
```

`build.mjs` emits two artifacts through esbuild:

| Artifact | Role |
|---|---|
| `lib/client.js` | The plugin entry: registers the fence layer and the stylesheet. Small, evaluated at boot. |
| `lib/client.mermaid.js` | The lazy chunk carrying Mermaid, fetched through `require.async('./client.mermaid.js')` on the first diagram. |

Both are wrapped in the `window.__ModuleLoader__.load({ id, factory })` form the
web shell's client module system registers, and both require `react` from the
shell's shared module table instead of bundling it.

Client sources are `.cjs` because the package is `"type": "module"` for the Host
half; the bundler emits CommonJS bodies inside the loader wrapper.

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

`pnpm run build && pnpm run pack` writes `dist/dsh-mermaid-<version>.tar.gz`: a
gzipped POSIX tar in the `npm pack` layout (`package/…`) holding exactly the
manifest's `files` list plus `package.json` — no sources, no `node_modules`, no
build tooling. Packing is reproducible (sorted entries, zeroed ownership and
timestamps), so the same build packs to the same bytes, and the command prints
the archive's SHA-256 to check.

Install the archive through **Plugins** → **Add plugin** with its absolute path:
the plugin manager reads a path ending in `.tar.gz` or `.tgz` as a tarball, and
`dsh plugin --profile <name> add file:<path>` does the same from a CLI. An HTTPS
tarball URL is accepted too.

A tarball install is a copy, not a link. Rebuilding this checkout does not change
the installed plugin: rebuild, repack, and install the new archive to upgrade.
The linked-directory install above stays the development loop.

### Switching from a linked install to an archive

Remove the linked bundle first (**Plugins** → the bundle → remove), then install
the archive. If `node_modules/@local/dsh-mermaid` is still a junction into this
checkout, pnpm imports that directory as the package, meets this checkout's own
`node_modules`, and fails with `ERR_PNPM_EPERM ... symlink` when the profile and
the checkout are on different volumes (junctions cannot cross volumes, and
creating a real symlink needs a Windows privilege). Delete the leftover
reparse point and install again:

```bat
rmdir "C:\Users\<you>\.dsh\profiles\<profile>\node_modules\@local\dsh-mermaid"
```

`rmdir` removes only the junction, never this checkout.

## Layout

| Path | Role |
|---|---|
| `index.js` | Host half: an empty `apply`, because the bundle exists for its client module. |
| `cordis.patch.yml` | Inserts the `dsh-mermaid` Loader entry. |
| `src/client/index.cjs` | Fence layer registration, the diagram component, and the `shell.overlay` viewer. |
| `src/client/palette.cjs` | Reads the diagram palette from the live theme tokens. |
| `src/client/mermaid.cjs` | Lazy chunk: Mermaid initialization and `render`. |
| `src/client/styles.cjs` | Card and viewer stylesheet, injected once and owned by the plugin. |
| `src/client/locales.cjs` | The plugin's own UI copy in English and Chinese. |
| `build.mjs` | esbuild build that emits `lib/client.js` and `lib/client.mermaid.js`. |
| `locale/*.json` | Plugin Manager title, description, and detail document. |
| `docs/*` · `icon.svg` | Detail-page image and the plugin icon. |
