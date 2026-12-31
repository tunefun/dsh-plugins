# DeepSeek Harness 的 TikZ 示意图

[English](README.md) | 中文

一个 DSH 插件：把 Chat 里标记为 `tikz` 的代码围栏渲染成 SVG 示意图。消息结束流式输出后，
代码块会被图形替换，消息的其余部分保持不变。

图形在本机由 WebAssembly 版 TeX 引擎（`node-tikzjax`，即 TikZJax 的引擎）编译，因此不需要
安装 LaTeX、不加载浏览器 CDN 资源，也不经过任何远程渲染服务。

## 组成

源码是 `src/` 下的 TypeScript，`pnpm run build` 产出 `lib/index.js`（Host）、
`lib/tikz-worker.js` 与 `lib/client.js`（浏览器）。根目录的 `index.js` 只是转发到构建产物——
目录安装会解析到 `<包>/index.js`。

- `src/index.ts` — Host 半边。注册一条同源路由 `<origin>/dsh-tikz/`，提供 `status`、
  `render/<base64url 源码>`、`fonts.css`，以及 SVG 按字族名引用的 Computer Modern 字体文件。
  编译串行执行、按内容缓存；失败时把第一条 TeX 报错返回给前端。`Config` 是 schemastery
  schema，Loader 会据此校验每个字段并填入默认值。
- `src/tikz-worker.ts` — 编译 worker。所有图形都在这个线程里编译，绝不跑在 Host 上：引擎用
  `setTimeout` 续跑 TeX，而一次失败后它会丢弃 WASM 内存，迟到的续跑仍会写那块已释放的内存；
  在定时器里抛出的是 uncaught exception，会直接结束 Host 进程。worker 把它关在独立线程里，
  并且**每次失败都丢弃该 worker**，坏掉的引擎实例不会继续服务下一张图。
- `src/client/index.ts` — Client 半边，配套 `src/client/styles.module.css`（CSS Modules，构建期内联）与 `src/client/env.d.ts`
  （locale 键在编译期就是契约）。注册 `conversation.chat.markdown.fence` 里 key 为 `tikz` 的层，
  与内置的 `math`、`diff`、`patch` 层用的是同一个扩展点。围栏还在流式输出时显示代码块；
  消息落定后向 Host 路由取图，清洗 SVG 后内联。路由不可达时保留代码块并说明原因；
  编译失败时保留代码块，并在上方给出 TeX 报错。

路由地址一律按文档 origin 解析，从不假定是 `http(s)`：桌面端用 `dsh-app://app` 加载外壳，
它的协议处理器会把所有非静态资源路径转发给 Host 的 webserver，因此任何 scheme 判断都会
恰好在这个最常用的场景里把渲染层关掉。

`apply` 还会通过 `ctx.systemPrompt.section` 贡献一小段模型可见的说明——否则 agent 不知道
`tikz` 围栏会被画成图，只会输出普通代码。这是本插件唯一加进请求的内容。

图形使用 `currentColor` 描边，因此自动跟随浅色 / 深色主题。

## 交互

卡片对齐 Mermaid 图层的交互模型，两种围栏行为一致：

- 横幅包含 `TikZ` 标签、缩放（`−` / 百分比 / `+`）、**全屏查看**（图标按钮，tooltip 全屏查看）
  和 **复制** / **另存为** 下拉菜单。百分比本身是按钮，点了回到 100%（tooltip 适应），所以缩放不会把这一排撑宽。
- **复制**下拉菜单提供 SVG 标记和 PNG 位图（最高 2 倍自然尺寸）；**另存为**下拉菜单可下载
  源码、SVG 或 PNG 文件。卡片和全屏里都有，复制有「已复制 / 复制失败」反馈。
- 卡片和全屏都以图的自然宽度（最佳观看大小）为默认显示，只有自然宽度超出可用宽度时才缩到
  最大宽度（卡片是消息栏，全屏是窗口）。缩放档位 25%–300%；按住 Ctrl/Cmd 滚轮缩放
  （普通滚轮仍然滚动对话）；超过 100% 后卡片变成双向滚动区。
- **全屏查看**打开 `shell.overlay` 里的查看器：遮罩对话框、缩放控件、鼠标拖拽平移、`Esc`
  关闭、`+` / `-` / `0` 快捷键、Tab 焦点陷阱，关闭后焦点归还原处。图超出窗口时，
  右下角出现缩略导览，框出当前可见区域；点击或拖动它即可定位。
- 围栏源码保留在卡片后面，作为无障碍文本替代；编译失败时先显示原因，再显示源码。

## 安装与更新

profile 从打包好的 tarball 安装本插件，每个版本的模块路径都会变——Host 插件模块在进程内只
导入一次，所以只有路径变了改动才会真正生效。本目录下的 `node_modules` 只用于独立自检；
安装到 profile 的版本会用 profile 自己安装的 `node-tikzjax`。

```sh
pnpm install                     # 依赖与类型包
pnpm run check                   # 对 src/ 与 src/client 跑 tsc --noEmit
pnpm run build                   # 产出 lib/index.js、lib/tikz-worker.js、lib/client.js
pnpm pack --pack-destination dist
```

然后在 **Plugins** 里安装 `dist/tunefun-dsh-tikz-<版本>.tgz`（或用
`plugin_manager install_bundle`），再刷新页面。想让某个版本不重启 app 就生效，就要升
`version`。

不开页面也能确认 Host 半边是否在线：

```sh
curl http://127.0.0.1:<web 端口>/dsh-tikz/status
```

## 可选的本地引擎（中文、pgfplots）

内置引擎是只带 Computer Modern 的 e-TeX：无法排版中文，格式里也没有 `pgfplots`。装了真正的
TeX 发行版后，插件会改用它——`xelatex` 与 `dvisvgm`，在 `PATH`（或 `texBinDir`）里查找；
它支持 Unicode 标签以及该发行版自带的全部宏包。

由 `engine` 决定何时启用：

| `engine` | 行为 |
| --- | --- |
| `auto`（默认） | 用内置引擎；但含非 ASCII 文字的围栏在本机有工具链时改用本地引擎 |
| `wasm` | 始终用内置引擎；含非 ASCII 的围栏直接拒绝并说明原因 |
| `xelatex` | 始终用本地引擎；工具链缺失时请求返回 503 |

本地后端会编译 `\documentclass[border=2pt]{standalone}` + `tikz` + 你的库列表，仅在需要时
加入 `cjkPreamble`（默认 `\usepackage[UTF8]{ctex}`），在私有临时目录里以
`xelatex -no-shell-escape` 运行，再用 `dvisvgm --pdf --no-fonts` 转换（文字变成轮廓路径，
SVG 不依赖任何字体），最后删除该目录。`GET /dsh-tikz/status` 会在 `local` 字段里报告解析到的
两个可执行文件路径。

`auto` 还会自动重试：内置引擎因为格式里缺宏包或环境而失败时（`File … not found`、
`Environment … undefined`、`Undefined control sequence`），只要本机有工具链，就会改用本地
引擎再编译一次。本地文档会按围栏自己用到的环境补上宏包（`axis` → `pgfplots`、`circuitikz`、
`pgfcalendar`），再加上 `localPackages`，因此这类围栏既不用写 `\usepackage` 也不用改配置：
装了 TeX 之后，一张 pgfplots 图直接就能画。

依赖：一个提供 `xelatex`、`dvisvgm`、`standalone`、`tikz`、`ctex` 的 TeX 发行版（MiKTeX 或
TeX Live；MiKTeX 建议打开自动安装宏包，否则首次编译会停在缺包提示上）。两个可执行文件按
`texBinDir`、`PATH` 的顺序查找，每个进程只探测一次：成功和失败都会缓存，所以新装好的 TeX
要等插件重启后才被识别——在 Plugins 页保存一次配置也会重启它。探测在插件启动时异步进行，提示词段只在拿到结果之后才注册，因此激活后的第一次组装就已经是这台机器需要的措辞。

## 配置

在 **Plugins** 里打开本插件的页面，就能用表单修改下面的字段：客户端半边注册了
`plugins.bundle.config` 页面，所以表单会渲染在组合包描述与行列表之间。保存时会把候选配置
POST 给插件自己的 Host 路由，由它校验**完整**候选值再交给 profile 的 config editor 写入；
被拒绝的值会如实报错，配置文件保持不变。表单里还会显示是否检测到本地 TeX 发行版。

同样的字段也存在于补丁行的 `config` 里：

补丁行的 `config` 接受这些字段：

| 字段 | 默认值 | 含义 |
| --- | --- | --- |
| `engine` | `auto` | `auto`、`wasm` 或 `xelatex`，见上一节 |
| `texBinDir` | `""` | 在 `PATH` 之前搜索 `xelatex` 与 `dvisvgm` 的目录 |
| `cjkPreamble` | `\usepackage[UTF8]{ctex}` | 非 ASCII 围栏在本地编译时使用的中文设置 |
| `localPackages` | `""` | 每次本地编译额外加载的 `\usepackage`，逗号分隔 |
| `tikzLibraries` | `index.js` 里那份已验证的库列表 | 每张图都预加载的 `\usetikzlibrary` 列表 |
| `addToPreamble` | `\usepackage{amsmath}` 与 `\usepackage{amssymb}` | 加在 `\begin{document}` 之前的额外 LaTeX；格式里带了这两个宏包却不会加载，所以 `\tfrac`、`\dfrac`、`\text`、`\mathbb` 需要它 |
| `maxSourceBytes` | `24000` | 允许的最大围栏源码字节数 |
| `cacheEntries` | `200` | 内存中保留的已编译图形数量 |
| `timeoutMs` | `20000` | 单次编译的时限，超时则丢弃 worker（或本地进程） |

## 限制

- 内置 TeX 格式没有 `pgfplots`、`pgfcalendar`、`circuitikz`；用到它们的图只能靠本地引擎，
  `auto` 会在内置引擎报缺包后自动重试到本地引擎。
- 没有本地 TeX 时，围栏内容必须是 ASCII：格式里只有 Computer Modern，也没有 `CJKutf8` 或
  `ctex`，因此中文标签无法排版。路由会在编译前拒绝这类围栏并列出具体字符，提示段也会要求
  agent 用 ASCII 标签，除非用户明确需要其他文字。
- 图形在围栏流式输出结束后才渲染，不会边写边画。
- 编译失败或超时会丢弃编译 worker，下一张图要重新承担引擎启动开销（几秒）；成功的图复用热
  worker。
- 与本地 Web 服务上的其他具名路由一样，这条路由不需要页面会话即可访问；除非组合配置另行指定，
  服务只绑定回环地址。
- 已编译 SVG 按内容键缓存一小时；改配置会刷新。

## 参考素材

- 交互模型参考了同目录下的 `deepseek-harness-mermaid-plugin`（卡片 + 全屏查看器 + 缩放）。
- WASM 引擎为 [TikZJax](https://github.com/kisonecat/tikzjax) 的 Node 移植
  [node-tikzjax](https://github.com/prinsss/node-tikzjax)（LPPL-1.3c）。
