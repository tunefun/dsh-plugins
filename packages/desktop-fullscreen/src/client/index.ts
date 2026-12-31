import type { Context } from '@deepseek-ai/cordis'
import fullscreenCss from './fullscreen.css'

export function apply(ctx: Context): void {
  const root = document.documentElement
  // Desktop's preload marks the caption on Windows and Linux.
  if (!root.hasAttribute('data-windows-titlebar') || !document.fullscreenEnabled) return

  ctx.effect(() => {
    const style = document.createElement('style')
    style.textContent = fullscreenCss
    let pending = false
    let disposed = false
    let owned = false

    function sync(): void {
      // A preview can temporarily sit above the fullscreen workspace.
      if (!root.matches(':fullscreen')) {
        owned = false
        style.remove()
      }
    }

    async function exitOwned(): Promise<void> {
      if (owned && document.fullscreenElement === root) await document.exitFullscreen()
    }

    async function onKey(event: KeyboardEvent): Promise<void> {
      if (event.key !== 'F11' || event.defaultPrevented || event.isComposing ||
          event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      // Leave fullscreen previews and other plugins' fullscreen sessions alone.
      if (document.fullscreenElement && (!owned || document.fullscreenElement !== root)) return
      event.preventDefault()
      if (event.repeat || pending) return
      pending = true
      try {
        if (document.fullscreenElement) {
          await exitOwned()
        } else {
          await root.requestFullscreen()
          owned = document.fullscreenElement === root
          if (disposed) await exitOwned()
          else if (owned) document.head.append(style)
        }
      } catch (error) {
        console.warn('[desktop-fullscreen] F11 failed', error)
      } finally {
        pending = false
      }
    }

    window.addEventListener('keydown', onKey, true)
    document.addEventListener('fullscreenchange', sync)
    return () => {
      disposed = true
      style.remove()
      window.removeEventListener('keydown', onKey, true)
      document.removeEventListener('fullscreenchange', sync)
      if (!pending) exitOwned().catch(error => console.warn('[desktop-fullscreen]', error))
    }
  })
}
