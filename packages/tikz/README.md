# TikZ diagrams for DeepSeek Harness

English | [中文](README.zh.md)

A DSH bundle that renders ```tikz fences in Chat as SVG diagrams. The code block of a
settled fence is replaced by the drawing; everything else about the message stays the same.

The diagram is compiled on this machine by a WebAssembly TeX engine (`node-tikzjax`, the
TikZJax engine), so no LaTeX distribution, browser CDN, or remote rendering service is
involved.

## How it is built

The sources are TypeScript under `src/`; `pnpm run build` emits `lib/index.js` (Host),
`lib/tikz-worker.js`, and `lib/client.js` (browser). The root `index.js` only re-exports the
built Host module, because a directory install resolves to `<package>/index.js`.

- `src/index.ts` — Host half. Registers one same-origin route, `<origin>/dsh-tikz/`, and
  serves `status`, `render/<base64url source>`, `fonts.css`, and the Computer Modern faces
  the SVG references. Compilations are serialized and cached by content, and a failed
  compile is reported with the first TeX error. `Config` is a schemastery schema, so the
  Loader validates every field and supplies its default.
- `src/tikz-worker.ts` — the compile worker. Every diagram compiles on this thread, never on
  the Host's: the engine drives TeX through `setTimeout` continuations over a WASM memory it
  drops when a run fails, and a late continuation can write into that freed memory. Inside a
  timer that throws is an uncaught exception, which would end the Host process. The worker
  confines it, and each failure discards the worker, so a damaged engine instance never
  serves another diagram.
- `src/client/index.ts` — Client half, with `src/client/styles.module.css` (CSS Modules, inlined by the build) and `src/client/env.d.ts`
  (the locale keys are a compile-time contract). Registers the
  `conversation.chat.markdown.fence` layer keyed `tikz`, which is the same extension point
  the shipped `math`, `diff`, and `patch` layers use. While a fence streams it shows the
  code block; once the message settles it asks the Host route for the diagram, sanitizes the
  SVG, and inlines it. An unavailable Host route leaves the code block in place and says so;
  a failed compile keeps the code block and adds the TeX error beneath it.

Routes are addressed relative to the document, never to an `http(s)` origin: Desktop loads
the shell from `dsh-app://app` and its protocol handler forwards every non-asset path to the
Host webserver, so a scheme test would disable the layer exactly where it is most used.

`apply` also contributes one short model-facing section through `ctx.systemPrompt.section`,
because nothing else tells an agent that a `tikz` fence is drawn; without it a diagram
request would produce plain code. The section is the only thing this bundle adds to a
request.

Diagrams are emitted with `currentColor` ink, so they follow the light and dark themes.

## Interaction

The card follows the Mermaid layer's model, so the two fence types behave alike:

- A banner carries the `TikZ` label, zoom steps (`−` / level / `+`), **Full screen**
  (an icon, title `Full screen`),
  and the **Copy** / **Save as** dropdowns. The percentage is a button that resets
  to 100 % (title `Fit`), so zooming never widens the row.
- A **Copy** dropdown offers SVG markup and a PNG raster (up to 2× natural size) on
  the clipboard; **Save as** downloads the source, SVG, or PNG file. Both are in
  the card and the viewer and report copied/failed.
- The card and the full-screen viewer both open at the diagram's natural width (the
  best reading size) and only shrink to the available width when it is wider: the
  message width in the card, the window in the viewer. Zoom steps run from 25 % to
  300 %; Ctrl/Cmd + wheel zooms (a plain wheel still scrolls the conversation), and a
  view above 100 % becomes a two-way scroll surface.
- **Full screen** opens the `shell.overlay` viewer: masked dialog, zoom controls, drag to
  pan with a mouse, Escape to close, `+` / `-` / `0` shortcuts, a focus trap, and focus
  returned to the opener. When the diagram overflows the window, an overview thumbnail in
  the bottom-right corner frames the visible part; click or drag it to move the view
  there.
- The fence source stays behind the card as its text alternative, and a failed compile
  shows the reason first and the source beneath it.

## Install and update

The profile installs this bundle from a packed tarball, whose own module path changes with
each version — a Host plugin module is imported once per process, so a change only goes live
when that path changes. `node_modules` here exists for standalone checks; an installed
release gets `node-tikzjax` from the profile's own install.

```sh
pnpm install                     # dependencies and the type packages
pnpm run check                   # tsc --noEmit over src/ and src/client
pnpm run build                   # writes lib/index.js, lib/tikz-worker.js, lib/client.js
pnpm pack --pack-destination dist
```

Then install `dist/tunefun-dsh-tikz-<version>.tgz` from **Plugins** (or with
`plugin_manager install_bundle`) and reload the page. Bump `version` for every release that
must go live without restarting the app.

A quick check that the Host half is live, without opening the page:

```sh
curl http://127.0.0.1:<web-port>/dsh-tikz/status
```

## Optional local engine (CJK, pgfplots)

The embedded engine is de-TeX with Computer Modern only: it cannot typeset CJK text, and its
format has no `pgfplots`. When a real TeX distribution is installed, this bundle drives it
instead — `xelatex` plus `dvisvgm`, both found on `PATH` (or in `texBinDir`), which supports
Unicode labels and every package the distribution ships.

`engine` decides when that happens:

| `engine` | Behaviour |
| --- | --- |
| `auto` (default) | Embedded engine, except a fence with non-ASCII text, which uses the local toolchain when it exists |
| `wasm` | Always the embedded engine; non-ASCII fences are rejected with a message |
| `xelatex` | Always the local toolchain; requests fail with 503 when it is absent |

The local backend compiles `\documentclass[border=2pt]{standalone}` + `tikz` + your library
list, adds `cjkPreamble` (default `\usepackage[UTF8]{ctex}`, only for fences with non-ASCII
text), runs `xelatex -no-shell-escape` in a private temporary directory, converts with
`dvisvgm --pdf --no-fonts` (so the SVG carries glyph outlines and needs no fonts), and
removes the directory. `GET /dsh-tikz/status` reports the resolved paths under `local`.

`auto` also retries. When the embedded engine fails because its format lacks a package or
environment — `File … not found`, ``Environment … undefined``, `Undefined control sequence` —
the fence is compiled again with the local toolchain if the machine has one. The local
document declares the packages a fence's own environments need (`pgfplots` for `axis`,
`circuitikz`, `pgfcalendar`) plus `localPackages`, so such a fence needs no `\usepackage`
and no configuration: a `pgfplots` diagram simply works once a TeX distribution is present.

Requirements: a TeX distribution providing `xelatex`, `dvisvgm`, `standalone`, `tikz`, and
`ctex` (MiKTeX or TeX Live; MiKTeX users should enable automatic package installation, or
the first compile stops on a missing-package prompt). The two tools are looked up in
`texBinDir` and then on `PATH`, once per process: both outcomes are cached, so a freshly
installed distribution is picked up when the plugin restarts — saving its configuration
restarts it too. The probe runs asynchronously as the plugin starts, and the prompt section it
feeds is registered only once the answer is known, so the first assembly after activation
already carries the wording this machine needs.

## Configuration

Open this bundle's page under **Plugins** to edit these from a form: the client half
registers a `plugins.bundle.config` page, so the form renders between the bundle's
description and its rows. Saving posts to the bundle's own Host route, which validates the
complete candidate and writes it through the profile's config editor; a rejected value is
reported and the file stays unchanged. The form also shows whether a local TeX distribution
was detected.

The same fields live in the patch row's `config`:

The patch row accepts these fields under `config`:

| Field | Default | Meaning |
| --- | --- | --- |
| `engine` | `auto` | `auto`, `wasm`, or `xelatex`; see the local-engine section |
| `texBinDir` | `""` | directory searched before `PATH` for `xelatex` and `dvisvgm` |
| `cjkPreamble` | `\usepackage[UTF8]{ctex}` | CJK setup for local compiles of non-ASCII fences |
| `localPackages` | `""` | extra `\usepackage` names for every local compile, comma separated |
| `tikzLibraries` | the verified library list in `index.js` | `\usetikzlibrary` list preloaded for every diagram |
| `addToPreamble` | `\usepackage{amsmath}` and `\usepackage{amssymb}` | extra LaTeX added before `\begin{document}`; the format ships both packages but loads neither, so `\tfrac`, `\dfrac`, `\text`, and `\mathbb` need them |
| `maxSourceBytes` | `24000` | largest accepted fence source |
| `cacheEntries` | `200` | compiled diagrams kept in memory |
| `timeoutMs` | `20000` | one compile may run this long before its worker (or the local toolchain) is discarded |

## Limitations

- The embedded TeX format has no `pgfplots`, `pgfcalendar`, or `circuitikz`; diagrams using
  them work only through the local engine, which `auto` reaches by retrying after the
  embedded engine reports the missing package.
- Without a local TeX distribution, fence text must be ASCII: the format carries Computer
  Modern only and neither `CJKutf8` nor `ctex`, so CJK labels cannot be typeset. The route
  rejects such a fence up front with a message naming the characters, and the prompt section
  asks the agent for ASCII labels unless the user wants another script.
- A diagram renders after its fence stops streaming, not while it is being written.
- A failed or timed-out compile discards the compile worker, so the next diagram pays the
  engine start again (a few seconds); successful diagrams reuse the warm worker.
- The route is reachable without the page session, like every named route on the local Web
  server; the server binds loopback unless the composition says otherwise.
- Compiled SVG is cached per content key for an hour; a configuration change refreshes it.
