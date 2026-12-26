# Custom model metadata enrichment

English | [中文](README.zh.md)

Adds an **Enrich model metadata** panel at the bottom of **Settings → Models**. Pick one
**custom model API** provider declared in the current profile, read metadata from its
`/v1/models` endpoint, preview it, then fill in fields on that provider's **already
configured** models.

This is a companion plugin: it does not change DSH's built-in **Fetch available models**
button and does not alter the installed catalog for built-in providers.

## Use

1. Add a custom model API provider in **Settings → Models** and save at least one model.
2. Choose that provider in **Enrich model metadata** at the bottom of the page.
3. Select **Preview changes**. The panel shows how many models matched, fields that will
   be filled, existing different values that were kept, and parsing notes.
4. Select **Apply changes** once the preview looks right.

By default only **missing fields** are filled. A field that already has a different value
is listed under kept existing values and left alone. Tick **Overwrite existing values**
and preview again to replace those fields.

## Metadata read

The plugin reuses the four protocols DSH supports for a custom model API provider and
only asks the selected provider for its model listing:

| Protocol | Request |
| --- | --- |
| `openai-completions`, `openai-responses` | `GET {baseURL}/models` (Bearer) |
| `anthropic-messages` | `GET {root}/v1/models?limit=1000` (`x-api-key` + `anthropic-version`) |
| `google-generative-ai` | `GET {baseURL}/models?pageSize=1000` (`x-goog-api-key`) |

Fields mapped into the pi-ai profile:

| Endpoint field | Written field |
| --- | --- |
| `id` | Matches an existing model by id |
| `name` / `display_name` / `displayName` | `models[].name` |
| `contextWindow` / `context_window` / `context_length` / `max_input_tokens` / `limit.context` / `inputTokenLimit` (Gemini) | `models[].contextWindow` |
| `maxOutputTokens` / `max_output_tokens` / `maxTokens` / `max_tokens` / `limit.output` / `top_provider.max_completion_tokens` / `outputTokenLimit` (Gemini) | `models[].maxTokens` |
| `input_modalities` / `inputModalities` (only `text`, `image` accepted) | `models[].input` |
| `effort.supported_levels` | `models[].reasoningEfforts` (`off` becomes `null`; other levels use the same name as their wire value) |
| `effort.default_level` | Provider-level `reasoning`; written only when every matched model declares the same default level |
| `api_capabilities.anthropic_messages.system_prompt_update: "leading-only"` | `models[].compat.supportsMidConvoSystemMessages: false` (`anthropic-messages` only) |
| `api_capabilities.anthropic_messages.tool_update: "leading-only"` | `models[].compat.supportsMidConvoToolChanges: false` (`anthropic-messages` only) |
| `supported_protocols` | Used only to warn when the configured API is not declared supported; `api` is never changed |

Other fields (`credit`, `credit_history`, `output_modalities`, `owned_by`, etc.) are not
written.

## Boundaries

- **Only existing models matched by id are enriched**: no models are added, removed, or
  renamed. Extra models returned by the endpoint are only counted in a note.
- **Only user-declared custom providers are listed**: built-in pi-ai providers and
  deployment-owned providers supplied from a home patch are not eligible.
- **One protocol per provider**: DSH's custom model API profile has one `api`; the plugin
  never switches it.
- **Keys are not read or returned to the browser**: the Host resolves `apiKeyEnv` through
  the credentials service (or the launching environment). Only the current `api`,
  `baseURL`, and model count reach the browser. Custom `headers` in the provider profile
  are used for the request.
- **Only mappings this build understands are written**: unknown modalities, reasoning
  levels, protocol declarations, and `api_capabilities` values stay as notes; they are
  never guessed into configuration.
- Preview and apply each make one network request to the selected provider's listing
  endpoint. The plugin makes no other network requests and never changes another provider
  or a credential.
- Applying is guarded by both the settings revision and a digest of the previewed plan. If
  the provider configuration or the endpoint's metadata changes between Preview and Apply,
  the write is refused and the panel asks for a new preview.
- Disabling or removing the plugin removes the panel; metadata already written to the
  `llm-pi-ai` profile remains.

## Development

```sh
pnpm install --ignore-scripts
pnpm run check
pnpm run build
pnpm test
```

Verified against the APIs of DSH `0.3.0-rc.5` in a Desktop profile.
