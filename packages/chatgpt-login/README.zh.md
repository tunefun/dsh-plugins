# ChatGPT Plus 登录

[English](README.md) | 中文

在 DSH 的设置界面里登录和退出 OpenAI Codex（ChatGPT Plus/Pro）模型提供方。

![设置 → 模型的 OpenAI Codex 提供方卡片里的 ChatGPT Plus 登录面板](docs/preview.svg)

## 提供什么

当前 profile 配置了 `openai-codex` 提供方后，**设置 → 模型**里该提供方的卡片
会多出一个 **ChatGPT Plus** 面板：

- **登录 ChatGPT** —— 启动 DSH 已有的 OpenAI Codex 授权流程，并在页面里显示
  浏览器链接、设备码和需要回答的提示。
- **退出登录** —— 二次确认后删除 DSH 为 OpenAI Codex 保存的凭据记录
  （`llm-pi-ai/openai-codex`）。
- 实时显示已登录／正在登录状态、凭据到期时间，并保留重新打开 ChatGPT 授权页的链接。
- **用量** —— 登录后显示当前套餐，以及 5 小时／每周 Codex 额度窗口的剩余百分比和
  重置时间。设置页里有完整面板；侧栏底部的账号行右侧还有一个 Codex 风格的圆形
  **ChatGPT 额度** 按钮（双弧环 + 中央菱形），在任意主界面都能看到，悬停提示和无障碍
  标签里有剩余百分比摘要，点击展开详情。和 Codex 一样，顶部短弧表示 5 小时窗口的剩余
  百分比，底部较长的弧表示每周剩余百分比。它固定叠放在账号行右侧，不额外新增一行，因此
  工作区和会话列表的高度不变；侧栏折叠成图标栏时隐藏。详情卡片以按钮为中心，显示在按钮
  正上方。

它不是第二个模型提供方，只是给 `@deepseek-ai/dsh-llm-pi-ai` 已经为
`openai-codex` 注册的授权流程加了一个界面。模型请求走 ChatGPT 订阅额度，
而不是 OpenAI API key。

## 前提

- 开发和测试使用 DSH `0.4.0-rc.1`。与 mermaid 插件一样，本包不设置
  `engines.dsh` 版本门槛；DSH 升级后把类型包重新钉到当前版本并运行
  `pnpm run check`，由编译器暴露接口变化。
- 当前 profile 已配置 `openai-codex` 提供方。开发时使用的 desktop profile 里，
  它是 pi-ai 适配器 patch 中的一项 `providers.openai-codex`，例如：

  ```yaml
  - id: llm-pi-ai
    name: "@deepseek-ai/dsh-llm-pi-ai"
    config:
      providers:
        openai-codex:
          displayName: OpenAI Codex
  ```

- pi-ai 适配器已注册授权 flow；否则宿主会返回 `flow-unavailable`。

## 安装

### 用发布归档安装（推荐）

1. 从 [GitHub Releases](https://github.com/tunefun/dsh-plugins/releases) 下载
   `tunefun-dsh-chatgpt-login-<版本>.tgz`，或在本地执行
   `pnpm run build && pnpm run pack` 生成。
2. 在 DSH 打开 **插件 → 添加插件**，填写这个 `.tgz` 的绝对路径。
3. 启用 `@tunefun/dsh-chatgpt-login`，刷新页面。

tarball 安装是**拷贝**而不是链接：重新构建本仓库不会影响已安装的插件，升级时要安装
下一个归档。同一次发布还带有 `SHA256SUMS`，可用于校验下载的文件。

### 从本仓库安装（开发调试）

在 **添加插件** 里填 `packages/chatgpt-login` 目录的绝对路径。目录安装会链接到
签出目录，重新构建后刷新页面或重新启用 bundle 即可生效。新克隆的仓库没有 `lib/`
目录，请先构建。

## 构建与打包

```sh
cd packages/chatgpt-login
pnpm install --ignore-scripts
pnpm run check   # tsc --noEmit：宿主 + 客户端
pnpm run build   # 生成 lib/index.js 和 lib/client.js
pnpm test        # 路由测试与构建后的浏览器 bundle 测试
pnpm run smoke   # 对构建后的客户端做 SSR、对宿主入口做冒烟检查
pnpm run pack    # 生成 dist/tunefun-dsh-chatgpt-login-<版本>.tgz
```

源码全部是 TypeScript：`src/index.ts` 是宿主半侧，`src/client/index.tsx` 是浏览器
半侧，`src/shared.ts` 存放两侧共用的传输类型。根目录的 `index.js` 只有两行，用于
转发到构建产物 `lib/index.js`，与仓库里其他 TypeScript 包一致。TypeScript 和
DSH `0.4.0-rc.1` 的类型包只作为开发依赖；构建产物在运行时不依赖它们。

`pnpm run pack` 生成可复现的归档：条目排序、属主归一化、所有时间戳归零，所以同一个
构建重复打包得到的字节完全相同。归档来自清单的 `files` 列表加上 `package.json`，
内容为构建后的宿主与浏览器 bundle、patch、locale 文件、docs、图标和 README，不含源码、
测试、lockfile、构建工具、scripts 或 devDependencies。命令会打印 SHA-256 供核对。
仓库的发布 tag 会统一构建所有包，并连同 `SHA256SUMS` 一起发布；见
[仓库发布流程](../../README.zh.md#发布)。

构建产物（`lib/`）和打包归档（`dist/`）不纳入 git。

## 行为与限制

- 宿主在 `/chatgpt-login` 下提供六个仅 owner 可访问的 JSON 路由
  （`state`、`start`、`answer`、`cancel`、`logout`、`usage`）。它们经过 WebServer 的
  `required` 准入，并显式检查 owner 身份。
- 只有 flow 的提示和问题以及白名单内的用量字段会发给浏览器；access token、
  refresh token、账号标识和原始凭据记录不会离开宿主。
- 订阅用量来自 ChatGPT 的 Codex 后端
  （`https://chatgpt.com/backend-api/wham/usage`），也就是 Codex 自身用量视图使用的
  接口。该接口未公开，可能随时变化；DSH 本身没有额度查询 API。宿主会用已保存的
  OAuth 凭据读取它，必要时通过 `ctx.credentials.modifyRecord` 刷新凭据，并把成功的
  快照缓存 60 秒。浏览器只会收到套餐名、窗口时长、已用百分比、重置时间和是否达到
  上限；界面会把百分比换算成剩余量，用于悬停提示、卡片进度条和设置页里的面板。账号
  标识、邮箱、token 和原始响应都留在宿主。额外的按模型限额和 credits 不显示。插件加载
  期间，侧栏额度按钮大约每分钟刷新一次用量；宿主缓存避免了重复的后端请求。
- 同时只能有一个登录尝试（授权 seam 保证这一点）。`取消登录` 通过
  `ctx.authorization.cancel` 撤回；无人处理的尝试 15 分钟后超时。
- 登录尝试保存在运行中的 DSH 进程里；刷新页面不会丢，但卸载插件或重启 DSH 会。
- 退出登录只删除 DSH 本地保存的凭据，不会在 OpenAI 侧吊销授权，也不会改变浏览器
  里的 ChatGPT 登录状态或 `openai-codex` 提供方配置。退出后 OpenAI Codex 模型的
  请求会因缺少凭据而失败，重新登录即可恢复。
- 面板只显示在 OpenAI Codex 提供方卡片里，不新增独立的设置分区。

## 文件

| 文件 | 用途 |
|---|---|
| `index.js` | 包入口，转发到构建产物 `lib/index.js` |
| `cordis.patch.yml` | 插入 `chatgpt-login` 这条 Loader 行 |
| `src/index.ts` | 宿主路由、登录尝试与提示状态、退出登录、用量缓存 |
| `src/usage.ts` | 读取并刷新 Codex 凭据；读取并白名单过滤 ChatGPT 用量 |
| `src/shared.ts` | 两侧共用的传输类型与路由常量 |
| `src/client/index.tsx` | 提供方卡片账号面板与侧栏底部的常驻额度入口 |
| `src/client/index.css` | 只使用主题 token 的样式（`tfl-` 前缀） |
| `src/client/locales.ts` | 中英文界面文案 |
| `src/client/env.d.ts` | 向槽位类型声明本插件的文案键 |
| `tsconfig.json` / `tsconfig.host.json` | 两侧各自的 TypeScript 配置 |
| `build.mjs` | 用 esbuild 打包 `lib/index.js` 与 `lib/client.js` |
| `pack.mjs` | 可复现的 `.tgz` 归档，用于插件管理器安装 |
| `smoke.mjs` | 渲染构建后的客户端并检查宿主入口 |
| `docs/*` · `icon.svg` | 详情页的配图/文档与插件图标 |
| `locale/*.json` | 插件管理器的标题、描述与详情文档声明 |
| `test/host.test.mjs` | 使用脚本化授权 flow 和桩用量后端的路由测试 |
| `test/client.test.mjs` | 加载构建后的浏览器 bundle 并检查其注册 |
