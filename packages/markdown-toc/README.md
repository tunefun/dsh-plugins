# Markdown TOC

English | [中文](README.zh.md)

`@tunefun/dsh-markdown-toc` outlines long replies in both the main Chat and
embedded side conversations in DeepSeek Harness. Main Chat defaults to a **Reply outline**
tab in the right sidebar and can switch to a draggable floating outline. Side
conversations default to a draggable floating outline and can move into a native
sidebar pane. Click a heading to jump to it. As you scroll, the outline
highlights the section you are reading.

![A long reply and its outline with the current section highlighted](docs/preview.svg)

## When the outline appears

A reply needs **more than 1,000 non-whitespace characters** in assistant text
and **at least three visible Markdown headings** (H1–H6). The outline uses the
headings rendered in Chat, not heading-like lines inside code blocks. It follows
one reply at a time, without combining headings from different turns.

- **During generation:** The plugin neither extracts nor displays headings for
  a reply while it is streaming.
- **After completion:** Neither the main Chat nor a side conversation opens the
  outline automatically. A completed reply that qualifies shows the floating
  entry on the right; click **Open outline** to view it. The button is hidden
  while the outline is open.
- **Reading history:** Completed replies do not open automatically either.
  Scroll to a qualifying reply and click its floating button when you want the outline.
- **Switching replies:** An open outline follows the reply in view. For short
  replies the button disappears and the tab shows an empty state without closing.
- **Switching sessions:** DSH restores main Chat's native sidebar tab. A main
  Chat floating outline and each side conversation's floating/split state are
  stored by session ID in this window's `sessionStorage`. Switching to a
  conversation that already has its outline open keeps its existing mode; it
  neither converts it to the preferred mode nor changes that preference.
  Outlines are cached in a `WeakMap` keyed by reply elements, so the cache does
  not keep them alive.

## Display modes and dragging

- **Main Chat:** Defaults to the native right-sidebar tab. The float icon at the
  top-right of the sidebar outline switches it to a floating directory; the
  sidebar icon in the floating header docks it back to the native sidebar.
- **Side conversations:** Default to a floating directory. Drag it by its header;
  movement is clamped to the current conversation area. The split icon in the
  header asks DSH for a native right-sidebar pane. The float icon at the top-right
  of that pane returns the outline to a draggable floating directory.
- **Compact icon buttons:** Split, Sidebar, Pin and Float show icons only,
  with tooltips explaining each action. The Float button is absolutely positioned
  at the panel's top-right so it adds no vertical row; list items reserve right
  padding so the icon does not cover their text.
- **Separate memory:** Changing mode is saved in `localStorage`. Main Chat remembers
  **Sidebar / Float** independently (default Sidebar); side conversations remember
  **Float / Split** independently (default Float).
- **Applied when opening from closed:** The remembered mode is used only when
  the outline is reopened from a closed state. Switching sessions preserves the
  actual mode of an already-open outline and never changes the preference.
- **Closing empty columns:** Switching from the sidebar or split pane to floating
  closes the native directory tab. If it was the last tab in its split pane,
  the emptied pane is merged away; if no tabs remain in the sidebar, the whole
  column collapses.

## Side conversations

Embedded conversations in the right sidebar (subagent chats and sessions dragged
into the sidebar) are supported too:

- Streaming replies are not parsed, and completion does not open the outline.
  Use the floating outline button on that side conversation to open it manually
  in its remembered mode; close it and reopen it as needed.
- Clicking a heading jumps within that side conversation. A floating outline is
  pinned by default (the pin button is highlighted). After unpinning, a manual
  scroll of the conversation collapses the outline, but the programmatic scroll
  caused by clicking a directory heading does not: the outline stays open for
  further navigation. Scrolling the outline list itself also does not collapse
  it. The preference is saved in this window's `localStorage` and applies to
  both main and side floating outlines. The close button or `Esc` still
  dismisses the outline.
- The split icon button in the floating header asks DSH to add a native
  right-sidebar pane for that side conversation's outline without leaving the
  conversation. The float icon at the top-right of the pane returns it to a floating
  directory. Closing the pane also restores the floating entry. The open pane
  follows the active side-chat tab: switching to another side conversation makes
  the same pane show that conversation's outline, and switching back restores
  the first one. Switching main sessions or side-chat tabs keeps the pane and
  its binding; closing the side-chat tab or unloading the plugin releases the
  outline pane it owns.
- Fullscreen side conversations keep both the floating entry and an already-open
  outline. The floating outline repositions to the fullscreen width and rises above the
  fullscreen pane; leaving fullscreen restores its normal layer and position
  without losing its open state or dragged position.
- Hidden side-chat tabs have no visible entry. Each side conversation owns its
  entry, mode and position, without taking over the main outline tab or sharing its state.

The plugin reads conversations locally. It does not change messages, request a
second model response, or add an outline to exported Markdown.

## Performance and cleanup

- Subscribe to a compact Turn-state signal from the Chat Store, not each output token. Turn-state changes refresh the current reply without opening any outline automatically.
- `IntersectionObserver` tracks visible replies, so reading-position changes inspect only those candidates rather than querying the whole conversation.
- Completed replies are cached in a `WeakMap` keyed by their DOM element. Revisiting a reply or reopening the outline reuses that result; short and interrupted replies are cached too.
- Section tracking stops while the outline is closed. Reply changes, reply removal and plugin unload release observers, listeners, animation frames and references.
- Main and side floating outlines reuse the same on-demand tracker and reply
  cache, adding position and keyboard listeners only while open and releasing
  them on close or unload. The conversation scroll listener exists only while a
  floating outline is open and unpinned. Dragging adds window pointer listeners
  only while the header is held and removes them on release.
- A split-pane outline follows its side conversation through a temporary
  per-tab channel. Switching the main session or another side-chat tab keeps the
  native pane and its saved binding and reconnects on return; closing the pane,
  closing the side-chat tab or unloading the plugin removes the channel and its
  listeners so no DOM references to a closed chat remain.

## Compatibility adapter

DSH's public sidebar API does not yet expose operations such as merging an
emptied split pane or activating another outline tab. Those compatibility
details are isolated in `src/client/dshSidebar.ts`: private-store access and
side-chat resource parsing live only there, with capability checks and a
public-close fallback. Check this file first when upgrading DSH.

## Install

**Disable the old personalized “Automatic Markdown outline” first.** The old
page and this package have different IDs. Enabling both creates duplicate tabs
and buttons.

1. Download `tunefun-dsh-markdown-toc-<version>.tgz` from a
   [GitHub release](https://github.com/tunefun/dsh-plugins/releases) that lists
   it, where `<version>` matches the package's `package.json`, or
   [build the archive](#build-and-package) locally.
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

`pnpm run pack` writes `dist/tunefun-dsh-markdown-toc-<version>.tgz` in this
package, using the `version` field from `package.json`.
The [repository release workflow](../../README.md#releases) uses a shared Git
tag for all packages. The archive name uses this package's version, not the
tag. Check its digest against the release's `SHA256SUMS`.
