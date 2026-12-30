# 路径增强

[English](README.md) | 中文

DSH 的安全路径字符串增强。第一个能力是接受盘符前带斜杠的 Windows 路径，例如 `/D:/Projects/app.py`。Node 的 Windows 路径解析会把它理解为当前盘根目录下名为 `D:` 的目录，于是 DSH 报找不到 `D:\D:\Projects\app.py`。

## 能力

- **Windows 斜杠盘符路径**：在 Windows 上，`read`、`write`、`edit`、`apply_patch`、`read_image` 以及其他调用 `ctx.fs` 的组件会把 `/D:/...` 解析为 `D:/...`。Chat 里指向 `/D:/...` 的 Markdown 文件链接也通过同一个提供者打开，指向文件夹的链接会在文件页中打开并定位该文件夹。

每个能力都是 `src/transforms/` 下的纯函数、无歧义归一化：只改变平台本身不可能表示的字面写法（Windows 文件名不允许 `:`），所以当前能力始终开启，不需要开关。未来如果某个增强可能重新解释合法路径，或超出字面写法的兼容范围，应放在单独且显式启用的插件里，而不是加到这里。

## 工作原理

插件直接包装当前的 `ctx.fs` 服务实例。原来的沙箱文件系统提供者保持注册，写入沙箱、版本校验和工作区包含检查都不变；只有接收原始路径的入口（`resolve`、`lstat`、`processPathFromHostPath`）会执行归一化链。安装后立即生效，不需要禁用原来的提供者，也不需要修改 profile。禁用或卸载插件会移除包装，恢复原始方法。

插件的 Client 半部分会在右侧栏打开会话文件地址之前，把同样的 `/D:/...` 写法归一化。没有这一步时，DSH 的工作区相对路径检查看到的是 `/D:/...` 而不是 `D:/...`，会拒绝在文件树中定位该文件夹。

不改变 `glob`、`grep`（ripgrep）和 shell 的 `workdir` 处理，也不作用于非本地执行主机。不带盘符的路径、标准的 `D:/...` 路径以及非 Windows 平台上的所有路径都保持不变。工作区文件树无法展开的文件夹仍遵循 DSH 原有规则：工作区之外的文件夹、工作区根目录本身或带 `..` 段的路径会留在预览标签页并显示原有错误。

## 安装

构建后在 DSH 中安装该包目录（**插件 → 添加插件**），或者先打包再安装：

```bash
cd packages/path-enhancements
pnpm install --ignore-scripts
pnpm run build
pnpm run pack   # dist/tunefun-dsh-path-enhancements-<version>.tgz
```

本插件适用于标准的 `fs-sandbox` 提供者，也适用于其他实现了 `resolve` 和 `lstat` 的文件系统提供者。

## 开发

Host 源码位于 `src/index.ts`，Client 源码位于 `src/client/index.ts`，每个路径变换位于 `src/transforms/`。`pnpm run build` 生成 `lib/index.js` 和 `lib/client.js`，根目录的 `index.js` 负责转发 Host 部分。`pnpm run check` 做类型检查，`pnpm test` 覆盖归一化逻辑、侧栏包装、Client 打包和清单接线，`pnpm run pack` 生成可复现的压缩包。
