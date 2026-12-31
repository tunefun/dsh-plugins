# 桌面全屏

在「插件 → 添加插件」中选择发布的 `.tgz`。如果选择本地源码目录，请先构建。

在 Windows 或 Linux 桌面版主窗口中按 **F11** 隐藏顶部菜单和窗口栏，再按 **F11** 恢复。若键盘默认使用多媒体键，请按 **Fn + F11**。焦点在嵌入式预览中时，先点击对话区。

插件使用标准全屏接口，不修改 DSH 安装文件，不接管浏览器或独立预览的全屏快捷键。

## 开发

在本包目录下使用 pnpm 11 执行：

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm run check
pnpm run build
pnpm run smoke
pnpm run pack
```

esbuild 将 `src/client/index.ts` 和全屏样式合并为 `lib/client.js`。冒烟测试直接运行该产物。安装包输出到 `dist/`，不含开发依赖。
