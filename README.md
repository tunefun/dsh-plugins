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

Point the profile at the packed tarball and register the bundle:

```jsonc
// ~/.dsh/profiles/<name>/package.json
{
  "dependencies": {
    "@local/dsh-mermaid": "file:<abs path>/packages/mermaid/dist/<tarball>.tgz"
  },
  "dsh": {
    "profile": { "bundles": ["@local/dsh-mermaid"] }
  }
}
```

## History

Both plugins were developed as standalone repositories. Their history was imported with
`git filter-repo --to-subdirectory-filter`, so every commit is still present under its
package path with the original author, date, and message. The commit SHAs differ from the
standalone repositories, because the paths inside each commit changed.

## Requirements

- Node.js and pnpm (each package pins its own dependency versions in its lockfile).
- A DSH build that exposes the `conversation.chat.markdown.fence` slot.
