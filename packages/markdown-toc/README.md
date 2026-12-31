# Markdown TOC

English | [中文](README.zh.md)

`@tunefun/dsh-markdown-toc` outlines long replies in both the main Chat and
embedded side conversations in DeepSeek Harness. Main Chat defaults to an outline
**docked inside the conversation content area on the right**: it takes up its own
width and pushes the reply, message bubbles and composer left. It can switch to
a draggable floating outline. Side conversations default to floating and can
switch to the same in-conversation dock. Click a heading to jump to it. As you
scroll, the outline highlights the section you are reading.

![A long reply with a docked outline inside the right side of the conversation, highlighting the current section](docs/preview.svg)

## When the outline appears

A reply needs **more than 1,000 non-whitespace characters** in assistant text
and **at least three visible Markdown headings** (H1–H6). The outline uses the
headings rendered in Chat, not heading-like lines inside code blocks. It follows
one reply at a time, without combining headings from different turns.

- **During generation:** The plugin neither extracts nor displays headings for
  a reply while it is streaming.
- **After completion:** Neither the main Chat nor a side conversation opens the
  outline automatically. A completed reply that qualifies shows the floating
  entry on the right; click **Open outline** to open it in the current preferred
  mode. The button is hidden while the outline is open.
- **Reading history:** Completed replies do not open automatically either.
  Scroll to a qualifying reply and click its floating button when you want the outline.
- **Switching replies:** An open outline follows the reply in view. For short
  replies the button disappears and the open outline shows an empty state
  without closing.
- **Switching sessions:** The actual open mode is stored by session ID in this
  window's `sessionStorage`. Switching to a conversation that already has its
  outline open keeps its existing mode; it neither converts it to the preferred
  mode nor changes that preference. Outlines are cached in a `WeakMap` keyed by
  reply elements, so the cache does not keep them alive.

## Display modes, dragging and resizing

- **In-conversation dock:** The main Chat default. The outline stays on the
  right side of the current conversation content area, takes up its own width
  and narrows the reply, message bubbles and composer to the left. It does not
  open a DSH right-sidebar tab or create a native split pane. DSH's own
  transcript width handles move with the transcript and remain usable. The dock
  has no auto-collapse: it stays open while the conversation scrolls. Drag its
  left edge to resize the outline; the reply and composer narrow with it. Hover over
  the outline or focus it from the keyboard to reveal the float and close icons
  at the top-right; move away and they hide, taking no permanent height. Use
  the float icon to switch to a floating outline, or the close button to
  dismiss it.
- **Floating:** The side-conversation default. Drag it by the top-center handle; movement is
  clamped to the current conversation area. Drag any edge or the bottom-right
  corner to resize its width, height or both. It is pinned by
  default (the pin button is highlighted). After unpinning, a manual scroll of
  the conversation collapses the outline, but the programmatic scroll caused by
  clicking a directory heading does not: the outline stays open for further
  navigation. Scrolling the outline list itself also does not collapse it. The
  close button or `Esc` dismisses it. Hover over the outline or focus it from
  the keyboard to reveal the pin, dock and close icons at the top-right; move
  away and they hide.
- **Hover toolbar:** There is no separate title bar; the list starts at the top
  of the panel. Float, Dock, Pin and Close live in a compact horizontal toolbar
  at the top-right. It is hidden normally and appears when the pointer enters
  the outline or keyboard focus is inside it. Buttons show icons only, with
  tooltips explaining each action. Floating outlines keep a thin drag handle at
  the top-center; its indicator appears only while the pointer is over that
  handle.
- **Separate memory:** Changing mode and resizing are saved in this window's
  `localStorage`. Main Chat remembers **Dock / Float** independently (default
  Dock); side conversations remember **Float / Dock** independently (default
  Float). Dock width and floating width/height are also stored separately for
  main and side conversations.
- **Applied when reopening from closed:** The actual mode of an open outline is
  stored per conversation. Switching sessions preserves that actual mode and
  never changes the preference. The current preferred mode is used only when
  reopening an outline from a closed state.

## Side conversations

Embedded conversations in the right sidebar (subagent chats and sessions dragged
into the sidebar) are supported too:

- Streaming replies are not parsed, and completion does not open the outline.
  Use the floating outline button on that side conversation to open it manually;
  close it and reopen it as needed.
- Clicking a heading jumps within that side conversation. A floating outline is
  pinned by default; unpinning, manual-scroll collapse, directory-click
  retention, dragging and resizing behave the same as in the main Chat, with
  sizes stored separately from the main Chat.
- A side conversation's outline can switch to the in-conversation dock. It then
  occupies the right side of that conversation's content area and narrows its
  reply and composer, without taking over the main outline or creating a native
  split pane.
- Fullscreen side conversations keep both the floating entry and an already-open
  outline. The outline repositions to the fullscreen width and rises above the
  fullscreen pane; leaving fullscreen restores its normal layer and position
  without losing its open state or dragged position.
- Hidden side-chat tabs have no visible entry. A side conversation's outline is
  mounted inside that conversation's own content area, so it is part of the
  sidebar DOM and hides with the right sidebar; expanding it again restores the
  previous open mode. Each side conversation keeps its own open state and
  outline content, without sharing the main outline's state or mixing
  conversations.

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
  floating outline is open and unpinned. Dragging and resizing add window
  pointer listeners only while the drag or resize handle is held and
  remove them on release.
- A docked outline observes only its conversation area and the window size,
  adapts to the content width and reserves space on the right. Switching to
  floating, closing it or unloading the plugin restores the original right
  margin and removes those listeners. Docked mode adds no scroll listener for
  directory jumps.
- The plugin does not create native DSH outline tabs or split panes and does not
  access the sidebar's internal store.

## Install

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
