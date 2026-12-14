# dsh-plugins

在 Chat 里渲染图表代码块的 DeepSeek Harness 插件合集，放在同一个仓库里维护。

| 包 | 代码块 | 渲染方式 |
| --- | --- | --- |
| [`packages/mermaid`](packages/mermaid) | ```` ```mermaid ```` | Mermaid 11，在 Web 客户端里渲染 |
| [`packages/tikz`](packages/tikz) | ```` ```tikz ```` | TikZJax（WebAssembly TeX），在 Host 上编译 |

两个包各自独立：有自己的 `package.json`、lockfile、构建脚本和文档（`README.md` 英文，
`README.zh.md` 中文）。

## 构建

构建产物不入库，clone 之后必须先构建才能安装：

```bash
cd packages/mermaid && pnpm install && pnpm run build
cd packages/tikz    && pnpm install && pnpm run build
```

`pnpm run check` 做类型检查，`pnpm run pack` 生成可安装的 tarball（输出在 `dist/`）。

## 装进 DSH 配置

把配置指向打包好的 tarball，并把 bundle 注册进去：

```jsonc
// ~/.dsh/profiles/<name>/package.json
{
  "dependencies": {
    "@local/dsh-mermaid": "file:<绝对路径>/packages/mermaid/dist/<tarball>.tgz"
  },
  "dsh": {
    "profile": { "bundles": ["@local/dsh-mermaid"] }
  }
}
```

## 历史

两个插件原来都是独立仓库。导入时用 `git filter-repo --to-subdirectory-filter` 把提交路径
整体加上了包目录前缀，因此每个提交都还在、作者/时间/message 也保持原样，只是因为路径变了，
提交的 SHA 与原来的独立仓库不同。

## 依赖

- Node.js 与 pnpm（每个包的 lockfile 各自锁定版本）。
- 暴露 `conversation.chat.markdown.fence` 插槽的 DSH 版本。
