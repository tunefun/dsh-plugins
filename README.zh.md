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

每次 release 两个包都会挂在同一个 release 里，所以这里也可以指向 GitHub Release：带版本号的
URL 可复现，`latest` 跟随最新 release 但不锁定版本：

```jsonc
// 锁定版本
"@tunefun/dsh-mermaid": "https://github.com/tunefun/dsh-plugins/releases/download/<tag>/tunefun-dsh-mermaid-0.3.7.tgz"
// 跟随最新 release（稳定资产名）
"@tunefun/dsh-mermaid": "https://github.com/tunefun/dsh-plugins/releases/latest/download/tunefun-dsh-mermaid.tgz"
```

## 发布

每次发布是"发布列车"：一个 tag 带上两个包，资产各自保留自己的版本号。

| 资产 | 用途 |
| --- | --- |
| `tunefun-dsh-mermaid-<version>.tgz` | 配置里锁定版本用这个 |
| `tunefun-dsh-tikz-<version>.tgz` | 同上 |
| `tunefun-dsh-mermaid.tgz`、`tunefun-dsh-tikz.tgz` | 稳定别名，供 `releases/latest/download/` 使用 |
| `SHA256SUMS` | `sha256sum -c SHA256SUMS` 校验 |

```bash
git tag v2026.12.14
git push origin v2026.12.14        # .github/workflows/release.yml 构建、打包并上传
```

稳定别名支持"装最新"，但 pnpm 会按 URL 缓存 tarball：别名只决定**全新安装**拿到什么，已经装过
的机器要删掉 lockfile 里那条记录才会重新下载。要可复现，就锁带版本号的那个资产名。

## 历史

两个插件原来都是独立仓库。导入时用 `git filter-repo --to-subdirectory-filter` 把提交路径
整体加上了包目录前缀，因此每个提交都还在、作者/时间/message 也保持原样，只是因为路径变了，
提交的 SHA 与原来的独立仓库不同。

## 依赖

- Node.js 与 pnpm（每个包的 lockfile 各自锁定版本）。
- 暴露 `conversation.chat.markdown.fence` 插槽的 DSH 版本。
