# 本地安装器

[English](README.md) | 中文

**安装仍由 DSH 的原生流程完成。** 本插件只在安装前增加归档步骤，随后把归档副本的路径交给 DSH；安装检查、依赖处理和插件启用仍由 DSH 负责。

## 为什么要先归档

用 DSH 自带的安装入口安装本地 `.tgz` 或 `.tar.gz` 时，DSH 会把压缩包路径记录为 `file:` 依赖。清空下载目录、移动安装包或重新构建项目后，已经安装的插件可能仍能运行，但后续安装其他插件、更新或重装依赖时，可能因为找不到原文件而失败。

**插件 → 本地安装**会先把安装包复制到当前配置并校验，再把归档副本交给 DSH 原生安装窗口。确认当前配置已经引用该副本后，就可以删除原始下载文件。本插件不替代原生安装器，也不直接修改配置清单。

![先归档本地安装包，再交由 DSH 原生安装流程](docs/preview.svg)

## 使用方式

1. 打开 **插件 → 本地安装**。选择或拖入可信的 `.tgz` / `.tar.gz`，点击 **归档并预览**。
   - 已经安装的本地插件会显示在 **仍依赖原文件** 下；直接点对应行的 **归档并预览** 即可迁移，无需重新选文件。
2. 核对包名、版本和 SHA-256，点击 **继续使用 DSH 安装** 打开原生安装窗口。安装会启用插件，并可能替换已有版本；请先确认来源并阅读提示。校验值只标识文件，不能证明发布者身份。
3. 在 DSH 中完成安装后回到本页，点击 **刷新并校验**。只有当前配置的依赖确实解析到该已校验归档时，副本才会显示为 **已引用**。如果安装取消或失败，请保留原文件。

原生安装窗口可能会询问同名插件替换、兼容性或构建脚本许可，这些提示和处理都属于 DSH；本插件不会绕过它们。本页面不会直接执行安装。

## 归档管理

副本保存在当前配置的 `tunefun-local-installer/archives/`，与临时下载目录分离。

- 新归档保留原文件名。同名但内容不同的包会加上 8 位内容校验值后缀；内容相同则复用已有副本。文件名无法在 Windows 或 POSIX 下安全保存时，改用包名和版本命名。
- SHA-256 同时作为稳定的归档标识。0.2 之前的版本以校验值作为实际文件名；已经被引用的旧路径保持不变。
- `tunefun-local-installer/names.json` 保存内容标识到文件名的映射。请保留整个 `tunefun-local-installer` 目录（包括此索引），即使停用本插件也不要删除。
- 展开归档的 **文件信息** 可查看完整路径和 SHA-256。**未引用** 的副本可以从历史记录重新安装，或在确认后删除；仍被配置依赖引用的副本无法删除。副本缺失或损坏时，重新选择相同原包即可恢复。
- 不会自动清理历史归档。请在没有安装任务时手动删除不再需要的未引用副本。

插件不额外限制压缩包大小、解压后大小或条目数量；归档校验受本机内存和磁盘空间限制。只接受 `package/` 目录布局、带 `dsh.bundle.patch` 声明且包名与版本有效的本地安装包。仅发现以 `.tgz` 或 `.tar.gz` 结尾的 `file:` 依赖，相对路径按当前配置目录解析。

Host 只提供一个仅所有者可用的 JSON 路由 `/tunefun-local-installer`，要求 DSH 已验证的所有者身份，并检查同源或配置的源地址。读取文件时只使用当前配置已声明的路径，或由所有者在文件选择器中提交的内容。浏览器页面接收包元数据和归档路径，不接收安装包内容。

## 安装

构建并安装到 DSH：

```bash
cd packages/local-installer
pnpm install --ignore-scripts
pnpm run build
```

开发时可在 DSH 中把 `packages/local-installer` 目录作为本地插件添加。目录安装会链接到当前签出目录，修改源码后需重新构建并重新启用或刷新插件。也可以执行 `pnpm run pack`，再通过 DSH 的添加插件窗口安装 `dist/tunefun-dsh-local-installer-<版本>.tgz`。如果想在迁移现有本地插件前试验，也可直接通过本插件自己的 **插件 → 本地安装** 标签页安装它，同样使用 DSH 原生安装流程。

本包要求 DSH `0.3.0-rc.5`（见 `engines.dsh`）。

## 开发

源码位于 `src/`，使用 TypeScript：`src/index.ts` 和 `src/archive.ts` 是 Host 部分，`src/client/index.tsx` 是浏览器部分，`src/shared.ts` 存放两侧共用的传输类型。根目录的 `index.js` 只负责转发到构建产物 `lib/index.js`，与仓库中其他 TypeScript 包一致。TypeScript、esbuild、React 和 DSH 类型包只是开发依赖。

```bash
cd packages/local-installer
pnpm install --ignore-scripts
pnpm run build      # 生成 lib/index.js 和 lib/client.js
pnpm run check      # 分别检查 Host 与 Client 的 TypeScript 类型
pnpm test           # 归档、迁移、文件大小与路由回归测试
pnpm run smoke      # 加载构建后的 Host 与 Client bundle，并渲染标签页
pnpm run pack       # 生成可复现的 dist/tunefun-dsh-local-installer-<版本>.tgz
```

`pnpm run pack` 生成可复现的归档：条目排序、属主归一化、时间戳归零，并打印 SHA-256。归档包含构建产物、patch、locale、详情文档和插图、图标以及中英文 README，不含源码、测试、lockfile、构建工具、scripts 或 devDependencies。`tar` 是运行时依赖，首次归档或校验时才动态加载，导入 Host 模块本身不会加载它。`lib/` 中的构建产物和 `dist/` 中的压缩包不入库。

本插件不注册工具、模型提示词、会话监听或定时器，不会增加对话上下文；归档列表只在打开 **本地安装** 标签页时请求。

仓库统一的发布流程见 [仓库说明](../../README.zh.md)。
