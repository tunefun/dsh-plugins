# Markdown TOC

English | [中文](README.zh.md)

`@tunefun/dsh-markdown-toc` outlines long replies in both the main Chat and
embedded side conversations in DeepSeek Harness. The main Chat uses a **Reply outline**
tab in the right sidebar; a side conversation uses a local outline drawer inside
its own panel. Click a heading to jump to it. As you scroll, the outline
highlights the section you are reading.

![A long reply and its outline with the current section highlighted](docs/preview.svg)

## When the outline appears

A reply needs **more than 1,000 non-whitespace characters** in assistant text
and **at least three visible Markdown headings** (H1–H6). The outline uses the
headings rendered in Chat, not heading-like lines inside code blocks. It follows
one reply at a time, without combining headings from different turns.

- **During generation:** The plugin neither extracts nor displays headings for
  a reply while it is streaming.
- **At turn completion:** The outline opens once if the turn finishes in the
  foreground and you’re reading its qualifying final reply. Intermediate steps,
  interrupted turns and background completions never trigger it.
- **Reading history:** Scrolling through completed replies does not open a
  closed outline. Click the floating **Open outline** button halfway down the
  right edge of Chat to open it. The button is hidden while the tab is open.
- **Switching replies:** An open outline follows the reply in view. For short
  replies the button disappears and the tab shows an empty state without closing.
- **Switching sessions:** DSH saves and restores the main tab as part of its
  native sidebar layout. Side-conversation drawer state is stored by session ID
  in this window's `sessionStorage` and restored when the conversation remounts.
  Outlines are cached in a `WeakMap` keyed by reply elements, so the cache does
  not keep them alive.

## Side conversations

Embedded conversations in the right sidebar (subagent chats and sessions dragged
into the sidebar) are supported too:

- Streaming replies are not parsed. When a visible foreground side conversation
  completes a turn while you are reading its qualifying final reply, its local
  outline drawer opens once.
- Completed history stays closed. Use the floating outline button on that side
  conversation to open the drawer; close it and reopen it as needed.
- Clicking a heading jumps within that side conversation. By default the overlay
  closes to reveal the target; the **Auto-close** button in the drawer header
  toggles that behavior. With auto-close off, the drawer stays open for further
  navigation. The preference is saved in this window's `localStorage`. The close
  button or `Esc` still dismisses the drawer.
- The **Split** button in the drawer header asks DSH to add a native right-sidebar
  pane for that side conversation's outline, without leaving the conversation.
  Closing the pane restores the floating entry. Closing or unmounting the side
  conversation releases the outline pane it owns.
- Hidden side-chat tabs never auto-open. Each side conversation owns its entry
  and drawer, without taking over the main outline tab or sharing its state.

The plugin reads conversations locally. It does not change messages, request a
second model response, or add an outline to exported Markdown.

## Performance and cleanup

- Subscribe to a compact Turn-state signal from the Chat Store, not each output token. Only an observed in-progress Turn becoming completed can check its final reply.
- `IntersectionObserver` tracks visible replies, so reading-position changes inspect only those candidates rather than querying the whole conversation.
- Completed replies are cached in a `WeakMap` keyed by their DOM element. Revisiting a reply or reopening the outline reuses that result; short and interrupted replies are cached too.
- Section tracking stops while the outline is closed. Reply changes, reply removal and plugin unload release observers, listeners, animation frames and references.
- Side drawers reuse the same on-demand tracker and reply cache, adding position
  and keyboard listeners only while open and releasing them on close or unload.
- A split-pane outline follows its side conversation through a temporary
  per-tab channel. Closing the pane or unmounting the conversation removes the
  channel and its listeners so no DOM references to the closed chat remain.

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
