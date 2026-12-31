# dsh-plugins

[English](README.md) | 中文

DeepSeek Harness 插件合集，放在同一个仓库里维护。

| 包 | 代码块 | 渲染方式 |
| --- | --- | --- |
| [`packages/mermaid`](packages/mermaid/README.zh.md) | ```` ```mermaid ```` | Mermaid 11，在 Web 客户端里渲染 |
| [`packages/tikz`](packages/tikz/README.zh.md) | ```` ```tikz ```` | TikZJax（WebAssembly TeX），在 Host 上编译 |

| 包 | 能力 |
| --- | --- |
| [`packages/custom-model-metadata-enrich`](packages/custom-model-metadata-enrich/README.zh.md) | 在「设置 → 模型」底部添加「补全模型元数据」，从自定义模型 API 提供商的 `/v1/models` 补全它已配置模型的字段 |
| [`packages/chatgpt-login`](packages/chatgpt-login/README.zh.md) | 在「设置 → 模型」的 OpenAI Codex 提供方卡片里登录和退出 ChatGPT Plus/Pro，并在侧栏底部常驻显示订阅用量 |
| [`packages/markdown-toc`](packages/markdown-toc/README.zh.md) | 在主聊天的右侧栏和嵌入式侧边对话中显示可点击的目录。回复完成后，通过悬浮目录按钮手动打开。 |
| [`packages/chat-search`](packages/chat-search/README.zh.md) | 为主对话和侧边对话添加查找栏（Ctrl+F / ⌘F 打开，不添加按钮），在对话消息（AI 回复和用户消息）中高亮匹配并上下跳转 |
| [`packages/local-installer`](packages/local-installer/README.zh.md) | 在「插件 → 本地安装」中先归档本地 `.tgz` / `.tar.gz`，再把归档副本交给 DSH 原生安装流程；副本被引用后即可删除原始下载包 |
| [`packages/path-enhancements`](packages/path-enhancements/README.zh.md) | DSH 文件工具和文件链接的路径处理增强，首个能力支持盘符前带斜杠的 Windows 路径（如 `/D:/Projects/app.py`） |
| [`packages/desktop-fullscreen`](packages/desktop-fullscreen/README.zh.md) | Windows 和 Linux 桌面版按 F11 切换全屏 |

每个包各自独立：有自己的 `package.json`、lockfile、构建脚本和文档（`README.md` 英文，
`README.zh.md` 中文）。

## 构建

构建产物不入库，clone 之后必须先构建才能安装：

```bash
cd packages/mermaid && pnpm install && pnpm run build
cd packages/tikz    && pnpm install && pnpm run build
cd packages/custom-model-metadata-enrich && pnpm install --ignore-scripts && pnpm run build
cd packages/chatgpt-login && pnpm install --ignore-scripts && pnpm run build
cd packages/markdown-toc && pnpm install --ignore-scripts && pnpm run build
cd packages/chat-search && pnpm install --ignore-scripts && pnpm run build
cd packages/local-installer && pnpm install --ignore-scripts && pnpm run build
cd packages/path-enhancements && pnpm install --ignore-scripts && pnpm run build
cd packages/desktop-fullscreen && pnpm install --ignore-scripts && pnpm run build
```

`pnpm run check` 做类型检查，`pnpm run pack` 生成可安装的 tarball（输出在 `dist/`）。

## 装进 DSH 配置

使用 [Markdown 自动目录](packages/markdown-toc/README.zh.md#安装) 时，请先停用旧版个性化页面「Markdown 自动目录」，再启用 `@tunefun/dsh-markdown-toc`，以免出现重复入口。

先打包，再让配置指向 tarball：

```bash
cd packages/mermaid && pnpm run pack   # 生成 dist/tunefun-dsh-mermaid-<version>.tgz
```

```jsonc
// ~/.dsh/profiles/<name>/package.json
{
  "dependencies": {
    "@tunefun/dsh-mermaid": "file:<绝对路径>/packages/mermaid/dist/tunefun-dsh-mermaid-0.3.7.tgz"
  },
  "dsh": {
    "profile": { "bundles": ["@tunefun/dsh-mermaid"] }
  }
}
```

每次 release 所有包都会挂在同一个 release 里，所以这里也可以指向 GitHub Release。URL 同时带
tag 和版本号，可复现：

```jsonc
"@tunefun/dsh-mermaid": "https://github.com/tunefun/dsh-plugins/releases/download/<tag>/tunefun-dsh-mermaid-0.3.7.tgz"
```

## 发布

每次发布是"发布列车"：一个 tag 带上所有包，资产各自保留自己的版本号。

| 资产 | 用途 |
| --- | --- |
| `tunefun-dsh-mermaid-<version>.tgz` | 配置里锁定版本用这个 |
| `tunefun-dsh-tikz-<version>.tgz` | 同上 |
| `tunefun-dsh-custom-model-metadata-enrich-<version>.tgz` | 同上 |
| `tunefun-dsh-chatgpt-login-<version>.tgz` | 同上 |
| `tunefun-dsh-markdown-toc-<version>.tgz` | 同上 |
| `tunefun-dsh-chat-search-<version>.tgz` | 同上 |
| `tunefun-dsh-local-installer-<version>.tgz` | 同上 |
| `tunefun-dsh-path-enhancements-<version>.tgz` | 同上 |
| `tunefun-dsh-desktop-fullscreen-<version>.tgz` | 同上 |
| `SHA256SUMS` | `sha256sum -c SHA256SUMS` 校验 |

```bash
git tag v2026.12.14
git push origin v2026.12.14        # .github/workflows/release.yml 构建、打包并上传
```

所有资产名都带版本号，所以每个 release 里每个包只有一份，也不提供 `releases/latest/download/`
这种捷径：配置里写死要哪个 tag。这同时绕开了 pnpm 的 tarball 缓存——URL 只在包本身变化时才变。

## 历史

Mermaid 和 TikZ 两个插件原来都是独立仓库。导入时用 `git filter-repo --to-subdirectory-filter` 把提交路径
整体加上了包目录前缀，因此每个提交都还在、作者/时间/message 也保持原样，只是因为路径变了，
提交的 SHA 与原来的独立仓库不同。

## 依赖

- Node.js 与 pnpm（每个包的 lockfile 各自锁定版本）。
- 图表插件需要暴露 `conversation.chat.markdown.fence` 插槽的 DSH 版本；提供商元数据面板
  需要 `settings.models.footer` 插槽；ChatGPT Plus 登录面板需要
  `settings.models.provider-card` 插槽；本地安装器需要 DSH 插件页提供 `plugins.tab` 插槽；
  对话内搜索需要 `conversation.composer.dock` 插槽和客户端快捷键服务。
