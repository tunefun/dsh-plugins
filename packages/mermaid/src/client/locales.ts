/** Locale dictionaries registered for this plugin's own UI copy. */
import type { LocaleDictOf } from '@deepseek-ai/dsh-client-ui-slots'

/** English copy; the baseline locale every other dictionary falls back to. */
export const EN: LocaleDictOf<'dsh-mermaid'> = {
  copy: 'Copy source',
  copied: 'Copied',
  copyFailed: 'Copy failed',
  copySvg: 'Copy SVG',
  copyImage: 'Copy image',
  copyAs: 'Copy',
  saveAs: 'Save as',
  saveSvg: 'SVG file',
  savePng: 'PNG image',
  saveSource: 'Source file',
  rendering: 'Rendering diagram…',
  diagram: 'Mermaid diagram',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  zoomHint: 'Ctrl + wheel to zoom',
  fit: 'Fit',
  expand: 'Full screen',
  close: 'Close',
  overview: 'Overview',
  crashed: 'The Mermaid layer itself failed; its reason is above the source.',
  failed: 'This diagram could not be rendered, so its source is shown instead.',
}

/** Chinese copy. */
export const ZH: LocaleDictOf<'dsh-mermaid'> = {
  copy: '复制源码',
  copied: '已复制',
  copyFailed: '复制失败',
  copySvg: '复制 SVG',
  copyImage: '复制图片',
  copyAs: '复制',
  saveAs: '另存为',
  saveSvg: 'SVG 文件',
  savePng: 'PNG 图片',
  saveSource: '源码文件',
  rendering: '正在渲染图表…',
  diagram: 'Mermaid 图表',
  zoomIn: '放大',
  zoomOut: '缩小',
  zoomHint: 'Ctrl + 滚轮缩放',
  fit: '适应',
  expand: '全屏查看',
  close: '关闭',
  overview: '导览',
  crashed: '图层自身渲染失败，原因显示在源码上方。',
  failed: '此图表无法渲染，已改为显示源码。',
}
