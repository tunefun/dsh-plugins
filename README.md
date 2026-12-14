# dsh-plugins

DeepSeek Harness plugins that render diagram code fences in the Chat, kept together in one
repository.

| Package | Fence | Renderer |
| --- | --- | --- |
| [`packages/mermaid`](packages/mermaid) | ```` ```mermaid ```` | Mermaid 11, rendered in the Web client |
| [`packages/tikz`](packages/tikz) | ```` ```tikz ```` | TikZJax (WebAssembly TeX), compiled on the Host |

Each package is self-contained: its own `package.json`, lockfile, build script, and docs
(`README.md` in English, `README.zh.md` in Chinese).

## Build

The built bundles are not tracked, so a fresh clone has to be built before it can be
installed:

```bash
cd packages/mermaid && pnpm install && pnpm run build
cd packages/tikz    && pnpm install && pnpm run build
```

`pnpm run check` type-checks each package, and `pnpm run pack` produces the installable
tarball under `dist/`.

## Install into a DSH profile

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

Each release carries both packages, so the same line can point at a GitHub Release instead —
a versioned URL is reproducible, `latest` follows the newest release but is not pinned:

```jsonc
// pinned
"@tunefun/dsh-mermaid": "https://github.com/tunefun/dsh-plugins/releases/download/<tag>/tunefun-dsh-mermaid-0.3.7.tgz"
// newest release (stable asset name)
"@tunefun/dsh-mermaid": "https://github.com/tunefun/dsh-plugins/releases/latest/download/tunefun-dsh-mermaid.tgz"
```

## Releases

A release is a release train: one tag carries both packages, and each asset keeps its own
version.

| Asset | Use |
| --- | --- |
| `tunefun-dsh-mermaid-<version>.tgz` | pin this in a profile |
| `tunefun-dsh-tikz-<version>.tgz` | pin this in a profile |
| `tunefun-dsh-mermaid.tgz`, `tunefun-dsh-tikz.tgz` | stable aliases, for `releases/latest/download/` |
| `SHA256SUMS` | `sha256sum -c SHA256SUMS` |

```bash
git tag v2026.12.14
git push origin v2026.12.14        # .github/workflows/release.yml builds, packs and uploads
```

The alias names make "install whatever is newest" possible, but a tarball URL is cached by
pnpm, so an alias only decides what a *fresh* install gets — a machine that already installed
one keeps it until the lockfile entry is removed. Pin the versioned asset for anything
reproducible.

## History

Both plugins were developed as standalone repositories. Their history was imported with
`git filter-repo --to-subdirectory-filter`, so every commit is still present under its
package path with the original author, date, and message. The commit SHAs differ from the
standalone repositories, because the paths inside each commit changed.

## Requirements

- Node.js and pnpm (each package pins its own dependency versions in its lockfile).
- A DSH build that exposes the `conversation.chat.markdown.fence` slot.
