# Path enhancements

English | [中文](README.zh.md)

Safe path-string enhancements for DSH. The first capability accepts Windows paths written with a leading slash before the drive letter, for example `/D:/Projects/app.py`. Node's Windows path resolution would otherwise read that as the current drive's root plus a directory named `D:`, so DSH reports `D:\D:\Projects\app.py` as missing.

## Capabilities

- **Windows slash-drive paths** — on Windows, `read`, `write`, `edit`, `apply_patch`, `read_image` and other callers of `ctx.fs` resolve `/D:/...` as `D:/...`. Markdown file links in Chat that point at `/D:/...` open through the same provider, and a link to a folder opens the Files page at that folder.

Each capability is a pure, unambiguous normalization under `src/transforms/`: it only changes a spelling the platform cannot mean literally (Windows forbids `:` in file names), so the current capability is always on and needs no switch. A future enhancement that could reinterpret a valid path, or that changes behavior beyond spelling, belongs in a separate explicitly enabled plugin rather than here.

## How it works

The plugin wraps the active `ctx.fs` service in place. The shipped sandboxed filesystem provider stays registered and keeps its write sandbox, version guards and workspace containment; only the raw-path entry points (`resolve`, `lstat`, `processPathFromHostPath`) run the transform chain. Installing the plugin takes effect live, without disabling the shipped provider or editing the profile. Disabling or removing the plugin removes the wrapper and restores the original methods.

Its Client half normalizes the same `/D:/...` spelling in Session file addresses before the right sidebar opens them. Without that step, DSH's workspace-relative folder checks would see `/D:/...` instead of `D:/...` and refuse to reveal the folder in the Files tree.

It does not change `glob`, `grep` (ripgrep) or shell `workdir` handling, and does not apply to non-local execution hosts. Paths without a drive letter, standard `D:/...` paths and all paths on non-Windows platforms are unchanged. DSH's own rule still applies to folders the workspace tree cannot expand to: a folder outside the workspace, the workspace root itself, or a path with `..` segments stays in the preview tab with its normal error.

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

The Host source is `src/index.ts`, the Client source is `src/client/index.ts`, and each path transform lives under `src/transforms/`. `pnpm run build` emits `lib/index.js` and `lib/client.js`; the root `index.js` re-exports the Host half. `pnpm run check` type-checks, `pnpm test` covers normalization, sidebar wrapping, Client bundle wiring and manifest wiring, and `pnpm run pack` writes a reproducible archive.
