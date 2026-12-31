# Mermaid 图表

[English](README.md) | 中文

一个 DeepSeek Harness 插件：把聊天回复里的 ```` ```mermaid ```` 围栏渲染成图表。

## 功能

聊天把每个围栏代码块按语言分发到 `conversation.chat.markdown.fence` 槽。本插件在
`mermaid` 这个 key 上注册一层，用 [Mermaid](https://mermaid.js.org/) 11 渲染出的
SVG 顶替原来的普通代码块：

- 支持流程图、时序图、类图、状态图、实体关系图、甘特图、饼图、旅程图、象限图、
  需求图、git 图、C4、时间线、思维导图等图形类型。
- 配色来自宿主的主题令牌，因此图表跟随浅色/深色调色板；切换主题时已挂载的图表会
  就地重绘（旧图先留着，新图就绪再替换）。
- 外层卡片与自带代码块保持一致：同样的 16 px 圆角、9 px/14 px 横幅、16 px 内边距，
  左侧是 `Mermaid` 标签，右侧是 `Copy source`（复制源码）。Mermaid 分块加载期间，
  卡片显示 `Rendering diagram…`。
- `复制` 下拉菜单包含：源码、`复制 SVG`（合法 XML）、`复制图片`（PNG 位图，最高 2 倍自然
  尺寸、上限 4096 px）。`另存为` 下拉菜单可下载源码、SVG 或 PNG 文件。卡片和全屏里都有，
  复制有「已复制 / 复制失败」反馈。
- 横幅上带缩放控件（`− 100% +`）和全屏图标按钮（tooltip `Full screen` / 全屏查看）。百分比本身是按钮，点了回到
  100%（tooltip 适应 / Fit），所以缩放不会改变这一排的宽度。档位从 25%（缩小）到 300%（放大），放大后在卡片内滚动、高度上限为视口高度的
  70%。在图上 `Ctrl`/`Cmd` + 滚轮可缩放，普通滚轮仍然滚动对话。
- `Full screen` 把同一张图放进宿主的浮层：铺满窗口的遮罩对话框（只保留宿主弹窗的
  24 px 内缩），带同样的缩放控件、`Ctrl`/`Cmd` + 滚轮缩放、鼠标拖动平移、
  `+`/`-`/`0` 键盘缩放与重置，`Esc` 或点击遮罩关闭；关闭后焦点回到原围栏。图超出窗口
  时，右下角出现缩略导览，框出当前可见区域；点击或拖动它即可定位。
- 卡片和全屏都以图的自然宽度（Mermaid 按字号排版出的最佳观看大小）作为默认显示，
  只有自然宽度超出可用宽度时才缩到最大宽度（卡片是消息栏，全屏是窗口）。两边都从
  100% 开始；百分比相对这个默认大小。图表文字使用会话正文的字号
  （`--dsh-content-font-size`）。
- 回复仍在流式输出时，围栏继续显示源码（半张图无法解析）；空围栏同样显示源码。
- Mermaid 解析失败的围栏，会在源码上方显示一行本地化提示，并给出 Mermaid 自己的
  解析错误（含代码帧），使用等宽字体、限制高度并可滚动；源码块仍在其下方，便于就地
  修改。
- 只接管 `mermaid` 这一种语言。其他围栏、文件预览与 Markdown 编辑器都不受影响。

- 宿主半边注册了一个 `ui:mermaid` 提示段，让模型知道这个客户端确实会渲染图表：说明
  哪种围栏语言会渲染、什么样的内容值得画成图，以及图表应控制在聊天栏宽度内可读的规模。
  位置在**可复用指令段**（order `9500`，紧跟 `DELIVERABLE_FILE_REFERENCES` 之后、本地
  事实段之前），约 330 字符。没有它，模型无从得知这件事，只会在更适合画图的地方写散文。

## 限制

- 渲染完全本地：Mermaid 打包在插件的懒加载分块里，渲染不发起网络请求，离线可用。
- 图表是静态矢量图：节点不是链接，点击图形内部没有交互。
- 缩放倍率是相对"适应宽度或自然宽度"，100% 表示"放到能放下的最大"，不是浏览器
  缩放意义上的 1:1。
- 全屏视图保留宿主弹窗的 24 px 内缩，"全屏"指窗口减去这圈内边距，而不是贴边的无边框
  接管。
- 滚轮缩放需要 `Ctrl`/`Cmd`：卡片上的普通滚轮必须留给对话滚动。
- 渲染是一个接一个串行执行的，所以一条回复里有多张图时会依次绘制。
- Mermaid 自身的 `maxTextSize` 上限会让过大的围栏保留为代码块，而不生成图表。
- 围栏的 `meta`（语言之后的其余信息串）会被忽略。
- 插件只在 Web 客户端生效；Headless 与 SDK 会话不渲染聊天界面。
- 提示段位于宿主侧且无条件注册：若某个 profile 在没有 Web 客户端的情况下装了本 bundle，
  模型仍会被告知"图表会渲染"。禁用该 bundle 会同时移除两半。

## 安装

### 用归档安装（推荐）

1. 取得 `dist/tunefun-dsh-mermaid-<版本>.tgz`：执行 `pnpm run build && pnpm run pack`，
   或直接取用 `dist/` 里已有的归档。
2. 在 Web GUI 打开 **Plugins** → **Add plugin**，填入归档的绝对路径。以 `.tar.gz` 或
   `.tgz` 结尾的路径会按 tarball 安装；命令行等价写法是
   `dsh plugin --profile <名字> add file:<路径>`。
3. 启用该 bundle，然后硬刷新页面（Ctrl+R / Cmd+R）。

tarball 安装是**拷贝**而不是链接：重新构建本仓库不会影响已安装的插件，升级就安装下一个
归档。

### 从本仓库安装（开发调试）

把 **Add plugin** 指向本目录：安装会**链接**签出目录，`pnpm run build` 的产物直接生效，
重载 Loader 行即可看到新构建。新克隆的仓库没有 `lib/`（构建产物不入版本库），请先执行
`pnpm install` 与 `pnpm run build`。

链接安装会给**下一次**安装埋一个坑：在链接仍然存在时改装有归档会失败。详见
[链接安装之后改装归档](#链接安装之后改装归档)。

## 构建

```sh
pnpm install
pnpm run check   # tsc --noEmit：按宿主发布的类型声明做检查
pnpm run build
```

`build.mjs` 通过 esbuild 产出两个产物：

| 产物 | 作用 |
|---|---|
| `lib/client.js` | 插件入口：注册围栏层，并在工厂体开始时安装编译好的样式表。体积很小，启动时求值。 |
| `lib/client.mermaid.js` | 承载 Mermaid 的懒加载分块，第一张图出现时经 `require.async('./client.mermaid.js')` 取回。 |

两者都包装成 Web 壳的客户端模块系统所注册的
`window.__ModuleLoader__.load({ id, factory })` 形式，并且都从壳的共享模块表里
`require` `react`，而不是把它打进包里。

### 类型

客户端源码是 TypeScript（`src/client/*.ts`），`pnpm run check`（`tsc --noEmit`）
按宿主自己发布的声明做检查，版本对齐到正在运行的这一版：`dsh-client-ui-slots`、
`-ui-chat`、`-ui-layout`、`-ui-renderer`、`-ui-theme`、`-client-locale`、
`-ui-primitives`、`-package-manifest`，均为 `0.2.2-rc.5`。

这些包只以 `import type` 引入：插件运行时从不加载 Harness 的客户端包，所以它们只贡献
契约——槽 props、`t` 的键集合、主题快照——不贡献代码。`ctx.slots` / `ctx.theme` /
`ctx.locale` 的服务类型同样来自它们，因此本包的 `register` 调用是对着**真实槽契约**
检查的，而不是我手写的近似类型。

升级 DSH 时，把这些钉住的版本一起升上去再跑 `pnpm run check`：契约一旦变动，编译器会
直接指出哪个 prop、哪个键、哪个服务挪了位置。

包本身是 `"type": "module"`，因此 `.ts` 源码按 ES 模块处理；esbuild 输出 loader 包装
所需的 CommonJS 体，其中的 `require.async` 自由引用在运行时解析到壳注入的工厂
`require`。

### 样式

样式的写法与内置客户端包一致：写成 CSS 模块（`src/client/index.module.css`），由
**lightningcss** 以 `cssModules.pattern = '[hash]_[local]'` 编译，产物里每个类名都带
六位哈希前缀，因此不会和宿主或其它插件撞名。

每张编译后的样式表在产物里变成两样东西：

- 组件导入的**类名映射**（`styles.viewerPanel`），并且构建会校验：源码里
  `styles.<name>` 若在样式表中不存在，构建直接失败，而不是把 `undefined` 当类名传下去；
- 工厂体开头的一段**幂等安装**，形状与内置包逐字一致：

```js
if (typeof document !== 'undefined' && document.querySelector('style[data-plugin-css=' + JSON.stringify(id) + ']') === null) {
  const tag = document.createElement('style')
  tag.setAttribute('data-plugin', '@tunefun/dsh-mermaid')
  tag.setAttribute('data-plugin-css', '@tunefun/dsh-mermaid/index.module.css')
  tag.textContent = css
  document.head.appendChild(tag)
}
```

这就是 loader 的契约：它会在工厂体实例化期间认领新建的 `<style data-plugin>` 标签，
并在插件卸载或 HMR 重载时移除。因此本插件不再从 `apply` 里注入样式，也不自己写 DOM；
标签 id 是 `<包名>/<文件名>`，与随包发布的插件完全相同。

### 更新本地链接安装

本地目录安装链接的是这份签出目录，重新构建会就地改动文件——但已经打开的页面仍然跑着
它启动时那一代客户端模块。执行 `pnpm run build` 之后：

1. 重启该插件的 Loader 行（**Plugins** → 关掉再打开），让 Host 重新读取产物并发布
   新的 revision。
2. 硬刷新页面（Ctrl+R / Cmd+R），让页面按当前图重新启动。

跳过第 2 步时，Host 侧一切看起来都正常，但新构建不会被使用。

## 打包

`pnpm run build && pnpm run pack` 会写出 `dist/tunefun-dsh-mermaid-<版本>.tgz`：一个
`npm pack` 布局（`package/…`）的 gzip POSIX tar，内容正好是清单 `files` 列表加上
`package.json`，不含源码、`node_modules` 与构建工具。打包是可复现的（条目排序、属主与
时间戳归零），同一构建重复打包得到完全相同的字节，命令会打印 SHA-256 供核对。

安装方式：在 **Plugins** → **Add plugin** 里填这个归档的绝对路径。插件管理器会把以
`.tar.gz` 或 `.tgz` 结尾的路径识别为 tarball；命令行等价写法是
`dsh plugin --profile <名字> add file:<路径>`，也接受 HTTPS 的 tarball 地址。

tarball 安装是**拷贝**而不是链接，所以重新构建本仓库永远不会影响已安装的插件：升级
就是重新构建、重新打包，再安装下一个归档。

### 链接安装之后改装归档

在旧链接仍留在 profile 里时，用归档替换目录安装会失败。pnpm 会把链接指向的目录当成
"已安装的包"导入，在里面读到本仓库自己的 `node_modules`，再尝试把这些条目重建成符号
链接——Windows 在跨卷或缺少符号链接权限时就会拒绝：

```text
[ERR_PNPM_EPERM] [importPackage ...\node_modules\@tunefun\dsh-mermaid]
  EPERM: operation not permitted, symlink '<checkout>\node_modules\.pnpm\esbuild@...\node_modules\esbuild'
  -> '...\node_modules\@tunefun\dsh-mermaid_tmp_...\node_modules\esbuild'
```

"本仓库目录存在"本身就是症状的一部分：目录一旦被删掉，残留链接变成悬空，pnpm 会静默
替换而不是导入，于是不再报错。三步修好：

1. **Plugins** → 该 bundle → 移除。
2. 删掉残留链接：

   ```powershell
   pwsh -File tools/remove-stale-install.ps1
   ```

   脚本只解开 junction、绝不跟随它，因此本仓库的文件一个都不会少。没有 PowerShell 时
   等价命令是
   `cmd /c rmdir "%USERPROFILE%\.dsh\profiles\desktop\node_modules\@tunefun\dsh-mermaid"`；
   如果 `rmdir` 回答"目录不是空的"，说明那是一条拷贝安装而不是链接，用 `-Force` 重跑
   脚本即可。
3. 重新安装归档，并硬刷新页面。

## 目录结构

| 路径 | 作用 |
|---|---|
| `index.js` | Host 半边：注册 `ui:mermaid` 提示段，告知模型图表会被渲染。 |
| `cordis.patch.yml` | 插入 `dsh-mermaid` 这条 Loader 行。 |
| `src/client/index.ts` | 围栏层注册、图表卡片，以及 `shell.overlay` 里的全屏视图。 |
| `src/client/palette.ts` | 从实时主题令牌读出图表配色。 |
| `src/client/mermaid.ts` | 懒加载分块：Mermaid 初始化与串行化的 `render`。 |
| `src/client/index.module.css` | 卡片与全屏视图的样式：CSS 模块，类名由构建过程哈希。 |
| `src/client/css.d.ts` | `*.module.css` 导入的类名映射类型。 |
| `src/client/locales.ts` | 插件自身界面文案（中文与英文）。 |
| `src/client/env.d.ts` | locale 命名空间合并，让文案键成为编译期契约。 |
| `src/client/globals.d.ts` | 壳注入的 `require.async`，本包唯一需要的外部环境声明。 |
| `tsconfig.json` | 对 `src/` 的严格 `noEmit` 类型检查。 |
| `build.mjs` | esbuild 构建脚本，产出 `lib/client.js` 与 `lib/client.mermaid.js`。 |
| `pack.mjs` | 可复现的 `.tgz`（gzip tar）打包，用于插件管理器安装。 |
| `tools/remove-stale-install.ps1` | 解开残留的目录安装链接，让归档能够安装。 |
| `locale/*.json` | 插件管理器的标题、描述与详情文档声明。 |
| `docs/*` · `icon.svg` | 详情页配图与插件图标。 |
