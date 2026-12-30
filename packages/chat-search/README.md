# Chat search

English | [中文](README.zh.md)

`@tunefun/dsh-chat-search` adds a find bar to DeepSeek Harness main and side conversations so you can quickly locate text in long conversations.

## Open the find bar

- Press `Ctrl+F` (`⌘F` on macOS) inside the conversation you want to search — the main conversation or a side conversation. The plugin adds no search button.
- In the main conversation, clicking its transcript or composer gives it focus; for a side conversation (a subagent chat, a branched side chat, or a session dragged into the right sidebar), click inside its transcript or composer as well.
- If text is selected in the conversation body, pressing `Ctrl+F` / `⌘F` uses that selection as the search query and starts on the selected occurrence — the view does not scroll or jump at all; only `Enter` / `Shift+Enter` or the arrow buttons navigate to other matches. With no selection the current query is kept (reopening after close starts empty).
- Pressing the shortcut again while the bar is open focuses the field and selects the current query.
- Press `Esc` or click the close button on the find bar to close it.

## Using it

1. Type a query. Matching is case-insensitive and literal — characters such as `.*` are not treated as a regular expression.
2. Every match is highlighted, the current match uses a stronger color, and the count shows the position and total (for example `3/12`).
3. Press `Enter` for the next match and `Shift+Enter` for the previous one; the arrow buttons do the same. Jumping scrolls the transcript to the match.
4. Runs of whitespace match a single space, so a phrase still matches across a soft line break; matches never cross paragraphs, list items, table cells, or different replies.
5. Up to 2,000 matches are kept for highlighting and navigation; a larger count shows `2000+`.

## Search scope

- Searches the rendered **AI reply bodies and user messages** (including steering messages and answers to your questions) of the owning conversation (the main conversation or the focused side conversation).
- Does not search reasoning, tool calls or tool results, or code block language labels; code block text itself is searchable.
- Searches only history already loaded in the page; click **Load earlier** at the top of the chat first to include older replies.
- Folded replies that stay in the page (for example, earlier replies collapsed by **Final answer only**) are still searched; jumping to one asks DSH to expand the matching process. Replies that are not rendered at all are outside the scope.
- Switching display modes or receiving new replies refreshes the results from the currently rendered content.
- While a reply is still generating, results refresh automatically as new content arrives.

## Interaction details

- Only one find bar is open at a time; opening it for another conversation closes the previous one and clears its highlights.
- Switching or leaving the session, selecting or collapsing a side conversation, or disabling the plugin closes the bar and clears highlights.
- `Ctrl+F` while the find field is focused refocuses the field and selects its query.
- `Ctrl+F` inside the code viewer keeps its original in-file search.
- Highlighting uses the browser's CSS Custom Highlight API. Browsers without it can still jump between matches, but without highlights.

## Install

1. Download an archive containing `tunefun-dsh-chat-search-0.1.0.tgz` from [GitHub Releases](https://github.com/tunefun/dsh-plugins/releases), or [pack it locally](#build-and-pack).
2. In DSH open **Plugins → Add plugin** and enter the absolute path of the archive.
3. Enable `@tunefun/dsh-chat-search` and refresh the page.

Installing an archive copies its files, so install a newer archive to upgrade. For development, build first and enter the absolute path of the `packages/chat-search` directory in **Add plugin** to link the local source. After rebuilding, disable and re-enable the plugin, then refresh the chat page.

## Build and pack

With Node.js and pnpm installed, run from the repository root:

```sh
cd packages/chat-search
pnpm install --ignore-scripts
pnpm run check
pnpm run build
pnpm run smoke
pnpm run pack
```

The archive is written to `dist/tunefun-dsh-chat-search-0.1.0.tgz` in this package.
The [repository release workflow](../../README.md#releases) publishes every package under one Git tag while each archive keeps its own version.
