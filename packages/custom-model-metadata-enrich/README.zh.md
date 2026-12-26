# 自定义模型元数据补全

[English](README.md) | 中文

在 DSH 的「设置 → 模型」页面底部增加「补全模型元数据」面板：选择一个已在当前 profile
中声明的**自定义模型 API** 提供商，从它的 `/v1/models` 读取元数据，预览后补全这个提供商
**已经配置**的模型字段。

这是配套插件，不修改 DSH 自带的「获取可用模型」按钮，也不改变内置提供商的模型目录。

## 使用

1. 先在「设置 → 模型」里添加一个自定义模型 API 提供商并保存至少一个模型。
2. 在页面底部「补全模型元数据」中，从下拉框选择这个提供商。
3. 点「预览更改」。面板会显示匹配数量、将补全的字段、已有不同值（默认保留）以及解析提示。
4. 确认后点「应用更改」。

默认**只填充缺失字段**。若字段已经存在且值与端点不同，会列在“保留已有值”中，不会覆盖；
需要覆盖时勾选「覆盖已有值」，再重新预览一次。

## 会读取哪些元数据

插件沿用 DSH 模型发现的四种协议，只请求所选提供商的模型列表：

| 协议 | 请求 |
| --- | --- |
| `openai-completions`、`openai-responses` | `GET {baseURL}/models`（Bearer） |
| `anthropic-messages` | `GET {root}/v1/models?limit=1000`（`x-api-key` + `anthropic-version`） |
| `google-generative-ai` | `GET {baseURL}/models?pageSize=1000`（`x-goog-api-key`） |

映射到 pi-ai 配置的字段：

| 端点字段 | 写入位置 |
| --- | --- |
| `id` | 按 id 匹配已有模型 |
| `name` / `display_name` / `displayName` | `models[].name` |
| `contextWindow` / `context_window` / `context_length` / `max_input_tokens` / `limit.context` / `inputTokenLimit`（Gemini） | `models[].contextWindow` |
| `maxOutputTokens` / `max_output_tokens` / `maxTokens` / `max_tokens` / `limit.output` / `top_provider.max_completion_tokens` / `outputTokenLimit`（Gemini） | `models[].maxTokens` |
| `input_modalities` / `inputModalities`（只接受 `text`、`image`） | `models[].input` |
| `effort.supported_levels` | `models[].reasoningEfforts`（`off` 映射为 `null`，其余等级映射为同名参数值） |
| `effort.default_level` | 路由级 `reasoning`；只有所有匹配模型都声明了相同默认等级时才写入 |
| `api_capabilities.anthropic_messages.system_prompt_update: "leading-only"` | `models[].compat.supportsMidConvoSystemMessages: false`（仅 `anthropic-messages`） |
| `api_capabilities.anthropic_messages.tool_update: "leading-only"` | `models[].compat.supportsMidConvoToolChanges: false`（仅 `anthropic-messages`） |
| `supported_protocols` | 只用于提示当前协议是否被声明为受支持，不修改 `api` |

其余字段（`credit`、`credit_history`、`output_modalities`、`owned_by` 等）不会写入。

## 边界

- **只按 id 补全已有模型**：不新增、不删除、不重命名模型。端点里多出来的模型只在提示中显示数量。
- **只处理用户层声明的自定义提供商**：内置 pi-ai 提供商和部署方从 home patch 提供的提供商不会出现在列表中。
- **一个提供商一条协议**：DSH 的自定义模型 API 提供商在配置中只能使用一种 `api`；插件不会切换它。
- **不读取或回传密钥**：Host 通过凭据服务解析提供商的 `apiKeyEnv`，或使用启动环境里的同名变量；浏览器只收到当前的 `api`、`baseURL` 和模型数量。提供商 profile 里配置的自定义 `headers` 会用于请求。
- **只支持当前安装可用的映射**：未知的模态、推理等级、协议声明和 `api_capabilities` 取值会作为提示保留，不会猜测写入。
- 应用时向所选提供商的列表端点发起一次网络请求（预览时也会）。除这个请求外插件不访问网络，不修改其他提供商或凭据。
- 应用同时由设置 revision 和预览计划的摘要保护。若预览与应用之间提供商配置或端点元数据发生变化，
  写入会被拒绝，面板会要求重新预览。
- 禁用或移除插件只移除面板；已经写入 `llm-pi-ai` profile 的模型字段保持不变。

## 开发

```sh
pnpm install --ignore-scripts
pnpm run check
pnpm run build
pnpm test
```

已在 DSH `0.3.0-rc.5` 的 Desktop profile 上核对 API。
