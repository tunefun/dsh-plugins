# Local installer

[English](README.md) | [中文](README.zh.md)

**Installation still uses DSH's native flow.** This plugin adds one step before it: archiving. The archive is then handed to DSH as the local package path, and DSH performs the install checks, dependency handling and plugin activation as usual.

## Why archive first?

When DSH installs a local `.tgz` or `.tar.gz` through its own Add plugin flow, it records the package path as a `file:` dependency. If you empty the Downloads directory, move the package or rebuild the project, already installed plugins may keep working, but a later plugin install, update or dependency restore can fail because the original file is gone.

The **Local install** tab under **Plugins** copies the package into the current profile first, verifies the copy, and passes the archived copy to the native DSH installation dialog. After the archive is referenced by the profile, you can delete the original download. The plugin does not replace the native installer, and it does not edit the profile manifest directly.

![A local plugin package archived before the native DSH installer runs](docs/preview.svg)

## Usage

1. Open **Plugins → Local install**. Choose or drop a trusted `.tgz` or `.tar.gz`. The package is archived automatically and, once verified, the Plugins page's native install dialog opens for the archived copy. There is no separate preview button or local confirmation dialog.
   - Already installed local packages appear under **Depends on original files**. Select **Archive and install** on that row to archive it and open the same native install dialog without picking the file again.
2. Confirm the installation in DSH's own dialog. Installation can enable the plugin and replace an existing version; review the package source first. A hash identifies the file, not its publisher, and is verified automatically before handoff. Unused archives in history can be installed again with **Install version**; the same automatic hash check runs first.
3. When the native install dialog closes, the page checks the profile automatically and shows whether the copy is **Referenced**. If installation was cancelled or failed, the result stays unconfirmed; keep the original file. **Check again** is available if the profile changed later.

Archive progress, delete confirmation, errors and verification results appear in a centered modal dialog using the host theme. Installation confirmation is DSH's native dialog, not a duplicate dialog from this plugin. Once that dialog closes, the page verifies the profile automatically and shows the result without a manual refresh. Escape or the backdrop dismisses a dialog when no operation is running, and focus returns to the control that opened it.

The native install dialog may ask about replacing an existing plugin, compatibility or build scripts. Those decisions and messages are owned by DSH; this plugin does not bypass them. The plugin row and its page never install a package directly.

## Archive management

Copies live in `tunefun-local-installer/archives/` inside the current profile. The directory is independent of the temporary download location.

- New archives keep the original basename. A different file with the same name gets an 8-character content-hash suffix; identical bytes reuse the existing copy. If a basename cannot be stored safely on Windows or POSIX, the package name and version are used instead.
- SHA-256 is also the stable archive identity. Archives created by versions before 0.2 used the hash as the filename; already referenced legacy paths are kept as-is.
- `tunefun-local-installer/names.json` maps content identities to filenames. Keep the whole `tunefun-local-installer` directory, including this index, even if you disable the plugin.
- Expand **File details** on an archive to see its full path and SHA-256. **Unused** archives can be installed again from history or deleted after confirming; archives that a profile dependency still references cannot be deleted. Missing or corrupt copies can be restored by choosing the same original package again.
- After an installation is verified and the new archive becomes **Referenced**, archived copies of the same package that are no longer referenced are deleted automatically, including the replaced version. The active copy and archives referenced by other dependencies are never removed. Copies left by cancelled or failed installations, and unrelated packages, stay in history until you remove them manually when no installation is running.

There is no additional compressed-size, unpacked-size or entry-count limit in the plugin. Archive validation is limited by available memory and disk space. Only local packages with a `package/` tar layout, a `dsh.bundle.patch` declaration and a valid package name/version are accepted. The plugin only discovers `file:` dependencies ending in `.tgz` or `.tar.gz`; relative paths are resolved from the profile directory.

The Host exposes one owner-only JSON route, `/tunefun-local-installer`. It requires DSH's authenticated owner peer and a same-origin or configured-origin request. Files are only read from paths already declared by the profile or sent by the owner's file picker. The browser page receives package metadata and archive paths, not file contents.

## Install

Build the package and install it into DSH:

```bash
cd packages/local-installer
pnpm install --ignore-scripts
pnpm run build
```

For a development install, add the `packages/local-installer` directory as a local plugin in DSH. Directory installs link to this checkout, so rebuild and re-enable or refresh the plugin after source changes. Alternatively run `pnpm run pack` and install `dist/tunefun-dsh-local-installer-<version>.tgz` through DSH's Add plugin dialog. To try this plugin without touching your existing local plugins, install it through its own **Plugins → Local install** tab; it uses the same native installation flow.

The package requires DSH `0.3.0-rc.5` (declared in `engines.dsh`).

## Development

The source is TypeScript in `src/`: `src/index.ts` and `src/archive.ts` form the Host half, `src/client/index.tsx` is the browser half, and `src/shared.ts` holds the wire types. The root `index.js` is a two-line forwarding module for the built `lib/index.js`, matching the other TypeScript packages here. TypeScript, esbuild, React and the DSH type packages are development dependencies only.

```bash
cd packages/local-installer
pnpm install --ignore-scripts
pnpm run build      # emits lib/index.js and lib/client.js
pnpm run check      # tsc for Host and Client
pnpm test           # archive, migration, size and route regression tests
pnpm run smoke      # loads the built Host + Client bundles and renders the tab
pnpm run pack       # reproducible dist/tunefun-dsh-local-installer-<version>.tgz
```

`pnpm run pack` writes a reproducible archive: sorted entries, normalized ownership and zero timestamps. It prints the SHA-256 and includes the built bundles, patch, locales, detail document and image, icon and both READMEs, but no source, tests, lockfile, build tooling, scripts or devDependencies. `tar` remains a runtime dependency; it is dynamically imported on the first archive operation, so importing the Host module does not load it. Build output in `lib/` and archives in `dist/` are not tracked.

The plugin registers no tools, model prompts, session listeners or timers. It does not add context to conversations. The archive page fetches the list only while the **Local install** tab is open.

See [the repository README](../../README.md) for the shared release process.
