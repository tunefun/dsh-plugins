# 路径增强

[English](README.md) | 中文

DSH 的安全路径字符串增强。第一个能力是接受盘符前带斜杠的 Windows 路径，例如 `/D:/Projects/app.py`。Node 的 Windows 路径解析会把它理解为当前盘根目录下名为 `D:` 的目录，于是 DSH 报找不到 `D:\D:\Projects\app.py`。

## 能力

- **Windows 斜杠盘符路径**：在 Windows 上，`read`、`write`、`edit`、`apply_patch`、`read_image` 以及其他调用 `ctx.fs` 的组件会把 `/D:/...` 解析为 `D:/...`。Chat 里指向 `/D:/...` 的 Markdown 文件链接也通过同一个提供者打开。

每个能力都是 `src/transforms/` 下的纯函数、无歧义归一化：只改变平台本身不可能表示的字面写法（Windows 文件名不允许 `:`），所以当前能力始终开启，不需要开关。未来如果某个增强可能重新解释合法路径，或超出字面写法的兼容范围，应放在单独且显式启用的插件里，而不是加到这里。

## 工作原理

插件直接包装当前的 `ctx.fs` 服务实例。原来的沙箱文件系统提供者保持注册，写入沙箱、版本校验和工作区包含检查都不变；只有接收原始路径的入口（`resolve`、`lstat`、`processPathFromHostPath`）会执行归一化链。安装后立即生效，不需要禁用原来的提供者，也不需要修改 profile。禁用或卸载插件会移除包装，恢复原始方法。

不改变 `glob`、`grep`（ripgrep）和 shell 的 `workdir` 处理，也不作用于非本地执行主机。不带盘符的路径、标准的 `D:/...` 路径以及非 Windows 平台上的所有路径都保持不变。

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

Host 源码位于 `src/index.ts`；每个路径变换位于 `src/transforms/`。`pnpm run build` 生成 `lib/index.js`，根目录的 `index.js` 负责转发。`pnpm run check` 做类型检查，`pnpm test` 覆盖归一化逻辑、包装行为和清单接线，`pnpm run pack` 生成可复现的压缩包。
