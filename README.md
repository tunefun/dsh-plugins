# dsh-plugins

English | [中文](README.zh.md)

DeepSeek Harness plugins, kept together in one repository.

| Package | Fence | Renderer |
| --- | --- | --- |
| [`packages/mermaid`](packages/mermaid/README.md) | ```` ```mermaid ```` | Mermaid 11, rendered in the Web client |
| [`packages/tikz`](packages/tikz/README.md) | ```` ```tikz ```` | TikZJax (WebAssembly TeX), compiled on the Host |

| Package | Capability |
| --- | --- |
| [`packages/custom-model-metadata-enrich`](packages/custom-model-metadata-enrich/README.md) | Adds **Settings → Models → Enrich model metadata** to fill one custom model API provider's configured models from its `/v1/models` metadata |
| [`packages/chatgpt-login`](packages/chatgpt-login/README.md) | Adds a **ChatGPT Plus** sign-in/sign-out panel to the OpenAI Codex provider card in **Settings → Models**, plus a persistent sidebar quota indicator for the ChatGPT subscription |
| [`packages/markdown-toc`](packages/markdown-toc/README.md) | Adds clickable outlines to the main Chat’s right sidebar and to embedded side conversations. Open them manually from the floating directory button after a reply finishes. |
| [`packages/chat-search`](packages/chat-search/README.md) | Adds a find bar to main and side conversations (opened with Ctrl+F / ⌘F, no button) that highlights matches in conversation messages (AI replies and user messages) and jumps between them |
| [`packages/local-installer`](packages/local-installer/README.md) | Adds **Plugins → Local install** to archive local `.tgz` / `.tar.gz` packages before handing the archived copy to DSH's native installer, so the original downloads can be removed once the copy is referenced |
| [`packages/path-enhancements`](packages/path-enhancements/README.md) | Safe path-string enhancements for DSH file tools and file links, starting with Windows paths written as `/D:/...` |
| [`packages/desktop-fullscreen`](packages/desktop-fullscreen/README.md) | Toggle desktop fullscreen with F11 on Windows and Linux |

Each package is self-contained: its own `package.json`, lockfile, build script, and docs
(`README.md` in English, `README.zh.md` in Chinese).

## Build

The built bundles are not tracked, so a fresh clone has to be built before it can be
installed:

```bash
cd packages/mermaid && pnpm install && pnpm run build
cd packages/tikz    && pnpm install && pnpm run build
cd packages/custom-model-metadata-enrich && pnpm install --ignore-scripts && pnpm run build
cd packages/chatgpt-login && pnpm install --ignore-scripts && pnpm run build
cd packages/markdown-toc && pnpm install --ignore-scripts && pnpm run build
cd packages/chat-search && pnpm install --ignore-scripts && pnpm run build
cd packages/local-installer && pnpm install --ignore-scripts && pnpm run build
cd packages/path-enhancements && pnpm install --ignore-scripts && pnpm run build
cd packages/desktop-fullscreen && pnpm install --ignore-scripts && pnpm run build
```

`pnpm run check` type-checks each package, and `pnpm run pack` produces the installable
tarball under `dist/`.

## Install into a DSH profile

For [Markdown TOC](packages/markdown-toc/README.md#install), disable the old personalized
**Automatic Markdown outline** before enabling `@tunefun/dsh-markdown-toc`. Running both
adds duplicate controls.

Build a tarball and point the profile at it:

```bash
cd packages/mermaid && pnpm run pack   # writes dist/tunefun-dsh-mermaid-<version>.tgz
```

```jsonc
// ~/.dsh/profiles/<name>/package.json
{
  "dependencies": {
    "@tunefun/dsh-mermaid": "file:<abs path>/packages/mermaid/dist/tunefun-dsh-mermaid-0.3.7.tgz"
  },
  "dsh": {
    "profile": { "bundles": ["@tunefun/dsh-mermaid"] }
  }
}
```

Each release carries every package, so the same line can point at a GitHub Release instead.
The URL names the tag and the versioned asset, so it is reproducible:

```jsonc
"@tunefun/dsh-mermaid": "https://github.com/tunefun/dsh-plugins/releases/download/<tag>/tunefun-dsh-mermaid-0.3.7.tgz"
```

## Releases

A release is a release train: one tag carries every package, and each asset keeps its own
version.

| Asset | Use |
| --- | --- |
| `tunefun-dsh-mermaid-<version>.tgz` | pin this in a profile |
| `tunefun-dsh-tikz-<version>.tgz` | pin this in a profile |
| `tunefun-dsh-custom-model-metadata-enrich-<version>.tgz` | pin this in a profile |
| `tunefun-dsh-chatgpt-login-<version>.tgz` | pin this in a profile |
| `tunefun-dsh-markdown-toc-<version>.tgz` | pin this in a profile |
| `tunefun-dsh-chat-search-<version>.tgz` | pin this in a profile |
| `tunefun-dsh-local-installer-<version>.tgz` | pin this in a profile |
| `tunefun-dsh-path-enhancements-<version>.tgz` | pin this in a profile |
| `tunefun-dsh-desktop-fullscreen-<version>.tgz` | pin this in a profile |
| `SHA256SUMS` | `sha256sum -c SHA256SUMS` |

```bash
git tag v2026.12.14
git push origin v2026.12.14        # .github/workflows/release.yml builds, packs and uploads
```

Every asset name carries a version, so a release holds exactly one copy of each package and
no `releases/latest/download/` shortcut exists: a profile names the tag it wants. That also
side-steps the tarball caching in pnpm — the URL only changes when the package does.

## History

The Mermaid and TikZ plugins were developed as standalone repositories. Their history was imported with
`git filter-repo --to-subdirectory-filter`, so every commit is still present under its
package path with the original author, date, and message. The commit SHAs differ from the
standalone repositories, because the paths inside each commit changed.

## Requirements

- Node.js and pnpm (each package pins its own dependency versions in its lockfile).
- A DSH build that exposes the `conversation.chat.markdown.fence` slot for the diagram
  plugins, the `settings.models.footer` slot for the provider metadata panel, and the
  `settings.models.provider-card` slot for the ChatGPT Plus login panel. The local installer
  needs a DSH release whose Plugins page exposes the `plugins.tab` slot. Chat search needs the
  `conversation.composer.dock` slot and the client shortcuts service.
