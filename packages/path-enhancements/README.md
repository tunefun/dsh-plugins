# Path enhancements

English | [中文](README.zh.md)

Safe path-string enhancements for DSH. The first capability accepts Windows paths written with a leading slash before the drive letter, for example `/D:/Projects/app.py`. Node's Windows path resolution would otherwise read that as the current drive's root plus a directory named `D:`, so DSH reports `D:\D:\Projects\app.py` as missing.

## Capabilities

- **Windows slash-drive paths** — on Windows, `read`, `write`, `edit`, `apply_patch`, `read_image` and other callers of `ctx.fs` resolve `/D:/...` as `D:/...`. Markdown file links in Chat that point at `/D:/...` open through the same provider.

Each capability is a pure, unambiguous normalization under `src/transforms/`: it only changes a spelling the platform cannot mean literally (Windows forbids `:` in file names), so the current capability is always on and needs no switch. A future enhancement that could reinterpret a valid path, or that changes behavior beyond spelling, belongs in a separate explicitly enabled plugin rather than here.

## How it works

The plugin wraps the active `ctx.fs` service in place. The shipped sandboxed filesystem provider stays registered and keeps its write sandbox, version guards and workspace containment; only the raw-path entry points (`resolve`, `lstat`, `processPathFromHostPath`) run the transform chain. Installing the plugin takes effect live, without disabling the shipped provider or editing the profile. Disabling or removing the plugin removes the wrapper and restores the original methods.

It does not change `glob`, `grep` (ripgrep) or shell `workdir` handling, and does not apply to non-local execution hosts. Paths without a drive letter, standard `D:/...` paths and all paths on non-Windows platforms are unchanged.

## Install

Build and install the package directory in DSH (**Plugins → Add plugin**), or pack a tarball and install it:

```bash
cd packages/path-enhancements
pnpm install --ignore-scripts
pnpm run build
pnpm run pack   # dist/tunefun-dsh-path-enhancements-<version>.tgz
```

The plugin works with the standard `fs-sandbox` provider and any other filesystem provider that implements `resolve` and `lstat`.

## Development

The Host source is `src/index.ts`; each path transform lives under `src/transforms/`. `pnpm run build` emits `lib/index.js`, which the root `index.js` re-exports. `pnpm run check` type-checks, `pnpm test` covers normalization, wrapping and manifest wiring, and `pnpm run pack` writes a reproducible archive.
