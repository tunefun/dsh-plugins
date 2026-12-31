# Desktop fullscreen

Install the release `.tgz` via **Plugins → Add plugin**. For a local directory, build it first.

Press **F11** in the main DSH Desktop window on Windows or Linux to hide the menu and title bar. Press **F11** again to restore them. Try **Fn + F11** on media keyboards. If an embedded preview has focus, click the chat first.

Uses the Fullscreen API without patching DSH or overriding browser or independent preview fullscreen shortcuts.

## Development

From this package directory, with pnpm 11:

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm run check
pnpm run build
pnpm run smoke
pnpm run pack
```

esbuild bundles `src/client/index.ts` and the fullscreen CSS into `lib/client.js`. Smoke tests run against that bundle. The installable archive in `dist/` excludes development dependencies.
