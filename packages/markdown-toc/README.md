# Markdown TOC

English | [中文](README.zh.md)

`@tunefun/dsh-markdown-toc` adds a **Reply outline** tab to the right sidebar of
DeepSeek Harness. Click a heading to jump to it. As you scroll, the outline
highlights the section you are reading.

![A long reply and its outline with the current section highlighted](docs/preview.svg)

## When the outline appears

A reply needs **more than 1,000 non-whitespace characters** in assistant text
and **at least three visible Markdown headings** (H1–H6). The outline uses the
headings rendered in Chat, not heading-like lines inside code blocks. It follows
one reply at a time, without combining headings from different turns.

- **During generation:** The outline opens once when the reply qualifies and
  updates as more headings appear. Close it and it stays closed for the rest of
  that reply unless you reopen it.
- **Reading history:** Scrolling through completed replies does not open a
  closed outline. Click the floating **Open outline** button halfway down the
  right edge of Chat to open it. The button is hidden while the tab is open.
- **Switching replies:** An open outline follows the reply in view. For short
  replies the button disappears and the tab shows an empty state without closing.
- **Switching sessions:** DSH saves and restores the tab as part of its native
  sidebar layout. The plugin keeps no separate open flag. A weakly keyed stream
  ID prevents repeated opening during generation without retaining the session.

The plugin reads the main conversation locally. It does not change messages,
request a second model response, or add an outline to exported Markdown.

## Install

**Disable the old personalized “Automatic Markdown outline” first.** The old
page and this package have different IDs. Enabling both creates duplicate tabs
and buttons.

1. Download `tunefun-dsh-markdown-toc-1.0.0.tgz` from a
   [GitHub release](https://github.com/tunefun/dsh-plugins/releases) that lists
   it, or [build the archive](#build-and-package) locally.
2. In DSH, open **Plugins → Add plugin** and enter the archive's absolute path.
3. Enable `@tunefun/dsh-markdown-toc` and reload the page.

An archive installation is a copy. To upgrade it, install the new archive.
For development, build first and pass the absolute path to `packages/markdown-toc`
instead. After rebuilding a linked checkout, toggle the plugin off and on and
reload Chat.

## Build and package

Run from the repository root with Node.js and pnpm installed:

```sh
cd packages/markdown-toc
pnpm install --ignore-scripts
pnpm run check
pnpm run build
pnpm run smoke
pnpm run pack
```

Version 1.0.0 produces `dist/tunefun-dsh-markdown-toc-1.0.0.tgz` in this package.
The [repository release workflow](../../README.md#releases) uses a shared Git
tag for all packages. The archive name uses this package's version, not the
tag. Check its digest against the release's `SHA256SUMS`.
