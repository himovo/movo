import { BrowserWindow, screen } from 'electron'
import {
  AGENT_CURSOR_BADGE_CSS,
  AGENT_CURSOR_HOTSPOT,
  AGENT_CURSOR_MARKUP,
} from '../../embedded_browser/agent_cursor_svg'
import type { DesktopPointerMove } from './cua_pointer_tracker'

function buildOverlayHtml(): string {
  const html = [
    '<!doctype html><html><head><meta charset="utf-8"><style>',
    'html,body{margin:0;padding:0;width:100vw;height:100vh;overflow:hidden;background:transparent;pointer-events:none;}',
    `.arrow{position:fixed;left:0;top:0;width:28px;height:28px;margin-left:${-AGENT_CURSOR_HOTSPOT.x}px;margin-top:${-AGENT_CURSOR_HOTSPOT.y}px;filter:drop-shadow(0 2px 6px rgba(37,99,235,.42));opacity:0;transition:opacity 180ms ease;will-change:transform,opacity;}`,
    '.pulse{position:fixed;left:0;top:0;width:44px;height:44px;margin:-22px;border:2.5px solid #3b82f6;border-radius:50%;opacity:0;background:radial-gradient(circle,rgba(59,130,246,.3) 0%,rgba(79,70,229,.08) 70%,transparent 100%);will-change:transform,opacity;}',
    AGENT_CURSOR_BADGE_CSS,
    '@media(prefers-reduced-motion:reduce){.arrow{transition:none}.dot{animation:none}}',
    '</style></head><body>',
    `<div class="pulse" id="pulse"></div><div class="arrow" id="arrow">${AGENT_CURSOR_MARKUP}</div>`,
    '<script>',
    'const arrow = document.getElementById("arrow");',
    'const pulse = document.getElementById("pulse");',
    'let curX = null, curY = null, motion = null, hideTimer = null;',
    'window.__movoPointerMove = (x, y, pressed) => {',
    '  clearTimeout(hideTimer);',
    '  if (curX !== null && (curX !== x || curY !== y)) {',
    '    const matrix = new DOMMatrixReadOnly(getComputedStyle(arrow).transform);',
    '    const fromX = Number.isFinite(matrix.m41) ? matrix.m41 : curX;',
    '    const fromY = Number.isFinite(matrix.m42) ? matrix.m42 : curY;',
    '    motion?.cancel();',
    '    const dx = x - fromX, dy = y - fromY, dist = Math.hypot(dx, dy);',
    '    const bend = Math.min(40, dist * 0.12);',
    '    const nx = dist ? -dy / dist : 0, ny = dist ? dx / dist : 0;',
    '    const frames = [0, 0.2, 0.4, 0.6, 0.8, 1].map((p) => {',
    '      const arc = Math.sin(Math.PI * p) * bend;',
    '      return { transform: `translate(${fromX + dx * p + nx * arc}px, ${fromY + dy * p + ny * arc}px)` };',
    '    });',
    '    arrow.style.transform = `translate(${x}px, ${y}px)`;',
    '    motion = arrow.animate(frames, { duration: Math.min(360, Math.max(160, dist * 0.45)), easing: "cubic-bezier(0.22, 0.72, 0.3, 1)" });',
    '  } else {',
    '    arrow.style.transform = `translate(${x}px, ${y}px)`;',
    '  }',
    '  curX = x; curY = y; arrow.style.opacity = "1";',
    '  if (pressed) {',
    '    pulse.style.transform = `translate(${x}px, ${y}px)`;',
    '    pulse.getAnimations().forEach((a) => a.cancel());',
    '    pulse.animate([{ opacity: 0.9, scale: "0.45" }, { opacity: 0, scale: "1.7" }], { duration: 480 });',
    '  }',
    '  hideTimer = setTimeout(() => { arrow.style.opacity = "0"; }, 3500);',
    '};',
    'window.__movoPointerHide = () => { clearTimeout(hideTimer); arrow.style.opacity = "0"; };',
    '</script></body></html>',
  ].join('')
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`
}

export class DesktopPointerOverlay {
  private window: BrowserWindow | null = null
  private ready: Promise<void> | null = null
  private activeBounds = { x: 0, y: 0, width: 0, height: 0 }

  show(move: DesktopPointerMove): void {
    void this.renderMove(move)
  }

  hide(): void {
    if (!this.window || this.window.isDestroyed()) return
    void this.window.webContents.executeJavaScript('window.__movoPointerHide?.()').catch(() => undefined)
  }

  dispose(): void {
    if (this.window && !this.window.isDestroyed()) {
      this.window.destroy()
    }
    this.window = null
    this.ready = null
  }

  private async renderMove(move: DesktopPointerMove): Promise<void> {
    const display = screen.getDisplayNearestPoint({ x: Math.round(move.x), y: Math.round(move.y) })
    const bounds = display.bounds
    const win = await this.ensureWindow(bounds)
    if (!win || win.isDestroyed()) return
    if (
      this.activeBounds.x !== bounds.x
      || this.activeBounds.y !== bounds.y
      || this.activeBounds.width !== bounds.width
      || this.activeBounds.height !== bounds.height
    ) {
      win.setBounds(bounds)
      this.activeBounds = { ...bounds }
    }
    if (!win.isVisible()) win.showInactive()
    const localX = Math.round(move.x - bounds.x)
    const localY = Math.round(move.y - bounds.y)
    await win.webContents
      .executeJavaScript(`window.__movoPointerMove?.(${localX}, ${localY}, ${move.pressed ? 'true' : 'false'})`)
      .catch(() => undefined)
  }

  private async ensureWindow(bounds: { x: number; y: number; width: number; height: number }): Promise<BrowserWindow | null> {
    if (this.window && !this.window.isDestroyed()) {
      await this.ready
      return this.window
    }
    const win = new BrowserWindow({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      transparent: true,
      frame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      closable: false,
      focusable: false,
      skipTaskbar: true,
      hasShadow: false,
      show: false,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    })
    win.setIgnoreMouseEvents(true, { forward: true })
    win.setAlwaysOnTop(true, 'screen-saver')
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    this.window = win
    this.activeBounds = { ...bounds }
    this.ready = win.loadURL(buildOverlayHtml()).then(() => undefined, () => undefined)
    await this.ready
    return win
  }
}
