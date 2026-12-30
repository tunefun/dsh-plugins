# ChatGPT Plus login

English | [中文](README.zh.md)

Sign in to and out of the OpenAI Codex (ChatGPT Plus/Pro) model provider from
DSH's settings UI.

![The ChatGPT Plus sign-in panel inside the OpenAI Codex provider card in Settings → Models](docs/preview.svg)

## What it adds

With an `openai-codex` provider configured, **Settings → Models** shows that
provider's card. The card gains a **ChatGPT Plus** panel with:

- **Sign in with ChatGPT** — starts DSH's existing OpenAI Codex authorization
  flow and shows its browser link, device code, and prompts in the page.
- **Sign out** — deletes the credential record DSH stores for OpenAI Codex
  (`llm-pi-ai/openai-codex`), after asking for confirmation.
- A live signed-in / signing-in state, the credential expiry, and the link to
  reopen the ChatGPT authorization page.
- **Usage** — while signed in, shows the plan name and the 5-hour / weekly
  Codex usage windows with the remaining percent and reset time. The settings panel
  has the full view; a compact Codex-style circular **ChatGPT quota** button
  (two ring arcs around a diamond) sits beside the account row at the sidebar
  foot and opens the same details on click. Like Codex, the top arc shows the
  5-hour window's remaining percentage and the longer bottom arc shows the
  weekly remaining percentage. Its tooltip and accessible label carry the
  remaining-percentage summary. It is fixed over that row instead of adding
  another footer row, so the workspace/session list keeps its height; it hides
  when the sidebar collapses to the icon rail. The details card is centered
  directly above the button.

The panel is not a second model provider. It drives the authorization flow
that `@deepseek-ai/dsh-llm-pi-ai` already registers for the `openai-codex`
provider. Requests use the ChatGPT subscription quota, not an OpenAI API key.

## Prerequisites

- DSH `0.4.0-rc.1` for development and testing. Like the mermaid plugin, this
  package does not set an `engines.dsh` gate; after a DSH upgrade, re-pin the
  type packages and run `pnpm run check` to surface contract changes.
- The `openai-codex` provider is configured for the current profile. In the
  desktop profile used during development that is a `providers.openai-codex`
  entry in the pi-ai adapter's patch, written for example as:

  ```yaml
  - id: llm-pi-ai
    name: "@deepseek-ai/dsh-llm-pi-ai"
    config:
      providers:
        openai-codex:
          displayName: OpenAI Codex
  ```

- The pi-ai adapter's authorization flow must be registered. The host half
  reports `flow-unavailable` when it is not.

## Install

### From a release archive (recommended)

1. Download `tunefun-dsh-chatgpt-login-<version>.tgz` from
   [GitHub Releases](https://github.com/tunefun/dsh-plugins/releases), or build
   and pack it locally: `pnpm run build && pnpm run pack`.
2. In DSH open **Plugins → Add plugin** and enter the absolute path to the
   `.tgz`.
3. Enable `@tunefun/dsh-chatgpt-login` and reload the page.

A tarball install copies the package: rebuilding this checkout does not change
the installed plugin, and upgrading means installing the next archive. The
release also carries a `SHA256SUMS` file for verifying downloads.

### From the checkout (development)

Point **Add plugin** at the `packages/chatgpt-login` directory. A directory
install links the checkout, so after rebuilding, reload the page or re-enable
the bundle. Build first: a fresh clone has no `lib/` directory.

## Build and packaging

```sh
cd packages/chatgpt-login
pnpm install --ignore-scripts
pnpm run check   # tsc --noEmit for Host and Client
pnpm run build   # writes lib/index.js and lib/client.js
pnpm test        # route tests and built-bundle registration tests
pnpm run smoke   # SSR smoke check of the built client and Host routes
pnpm run pack    # writes dist/tunefun-dsh-chatgpt-login-<version>.tgz
```

The source is TypeScript throughout: `src/index.ts` is the Host half,
`src/client/index.tsx` is the browser half, and `src/shared.ts` holds the wire
types both halves share. The root `index.js` is a two-line forwarder to the
built `lib/index.js`, following the other TypeScript packages in this
repository. TypeScript and the DSH `0.4.0-rc.1` type packages are dev
dependencies only; the built artifacts have no runtime dependency on them.

`pnpm run pack` writes a reproducible archive: entries are sorted, ownership is
normalized, and every timestamp is zero, so packing the same build twice yields
the same bytes. It comes from the manifest's `files` list plus `package.json`
and contains the built Host and browser bundles, the patch, locale files,
docs, icon and READMEs — not source, tests, lockfiles, build tooling, scripts,
or devDependencies. The command prints the SHA-256 for comparison. A release
tag builds every package in the repository and publishes its assets together
with `SHA256SUMS`; see the [release train](../../README.md#releases).

Build output (`lib/`) and packed archives (`dist/`) are ignored by git.

## Behaviour and limits

- The host serves six owner-only JSON routes under `/chatgpt-login`
  (`state`, `start`, `answer`, `cancel`, `logout`, `usage`). They are gated by the
  WebServer's `required` admission and an explicit owner-principal check.
- Only flow notices and prompts, plus whitelisted usage fields, cross to the
  browser. The access token, refresh token, account identifier, and raw
  credential record never leave the host.
- Subscription usage comes from ChatGPT's Codex backend
  (`https://chatgpt.com/backend-api/wham/usage`), the endpoint behind Codex's
  own usage view. It is undocumented and may change without notice; DSH itself
  exposes no quota API. The Host reads it with the stored OAuth grant,
  refreshes that grant through `ctx.credentials.modifyRecord` when needed, and
  caches a successful snapshot for 60 seconds. Only the plan name, window
  duration, used percent, reset time, and limit-reached flag reach the browser;
  the UI displays the complement as remaining percent in the tooltip, card bars,
  and settings panel. Account identifiers, e-mail addresses, tokens, and the raw
  response stay in the Host. Additional model-specific limits and credits are
  not shown. While the plugin is loaded, the sidebar button refreshes the usage
  about once a minute; the Host's cache keeps that from multiplying backend
  requests.
- One attempt can run at a time (the authorization seam enforces this). A new
  attempt gets a fresh state snapshot, and `Cancel sign-in` withdraws it
  through `ctx.authorization.cancel`. An abandoned attempt also times out
  after 15 minutes.
- An attempt lives in the running DSH process. Reloading the page does not
  lose it, but unloading the plugin or restarting DSH does.
- Signing out only deletes DSH's local credential. It does not revoke the grant
  with OpenAI and does not change your browser's ChatGPT session or the
  `openai-codex` provider configuration. Requests on OpenAI Codex models fail
  with a missing-credential error until you sign in again.
- The panel appears only inside the OpenAI Codex provider card; it does not add
  a separate Settings section.

## Files

| File | Purpose |
|---|---|
| `index.js` | Package entry; forwards to the built `lib/index.js` |
| `cordis.patch.yml` | Inserts the `chatgpt-login` Loader row |
| `src/index.ts` | Host routes, attempt/prompt state, sign-out, usage cache |
| `src/usage.ts` | Reads and refreshes the Codex grant; reads and whitelists ChatGPT usage |
| `src/shared.ts` | Wire types and route constants shared by both halves |
| `src/client/index.tsx` | Provider-card account panel and persistent sidebar quota entry |
| `src/client/index.css` | Theme-token styling (prefixed `tfl-`) |
| `src/client/locales.ts` | English / Chinese UI copy |
| `src/client/env.d.ts` | Declares the locale namespace keys to the slot types |
| `tsconfig.json` / `tsconfig.host.json` | TypeScript configuration for each half |
| `build.mjs` | Bundles `lib/index.js` and `lib/client.js` with esbuild |
| `pack.mjs` | Reproducible `.tgz` archive for Plugin Manager installs |
| `smoke.mjs` | Renders the built client and checks the built Host entry |
| `docs/*` · `icon.svg` | Detail-page image/document and plugin icon |
| `locale/*.json` | Plugin Manager title, description and detail document |
| `test/host.test.mjs` | Route-level tests with a scripted authorization flow and stubbed usage backend |
| `test/client.test.mjs` | Loads the built browser bundle and checks its registration |
