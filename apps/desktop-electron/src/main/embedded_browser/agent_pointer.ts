import type { WebContents } from 'electron'
import {
  AGENT_CURSOR_BADGE_CSS,
  AGENT_CURSOR_HOTSPOT,
  AGENT_CURSOR_MARKUP,
} from './agent_cursor_svg'

export interface AgentPointerEvent {
  x: number
  y: number
  pressed: boolean
  markup?: string
  badgeCss?: string
  hotspotX?: number
  hotspotY?: number
}

export function readAgentPointerEvent(params: Record<string, unknown>): AgentPointerEvent | null {
  if (!['mouseMoved', 'mousePressed', 'mouseReleased', 'mouseWheel'].includes(String(params.type))) return null
  if (typeof params.x !== 'number' || typeof params.y !== 'number'
      || !Number.isFinite(params.x) || !Number.isFinite(params.y)) return null
  return { x: params.x, y: params.y, pressed: params.type === 'mousePressed' }
}

// This isolated world owns only a visual layer. It never changes page fields or focus.
function renderPointer(event: AgentPointerEvent): void {
  const state = globalThis as typeof globalThis & {
    movoAgentPointer?: { host: HTMLElement; arrow: HTMLElement; pulse: HTMLElement; timer?: number; motion?: Animation; lastTime?: number; x?: number; y?: number; direction?: number }
  }
  let pointer = state.movoAgentPointer
  if (!pointer?.host.isConnected) {
    const host = document.createElement('div')
    host.setAttribute('aria-hidden', 'true')
    host.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important;overflow:hidden!important;'
    const root = host.attachShadow({ mode: 'closed' })
    root.innerHTML = `<style>
      *{pointer-events:none!important;box-sizing:border-box}
      .arrow{position:absolute;left:0;top:0;width:28px;height:28px;margin-left:${-(event.hotspotX ?? 4)}px;margin-top:${-(event.hotspotY ?? 4)}px;filter:drop-shadow(0 2px 5px rgba(37,99,235,.35));opacity:0;transition:opacity 180ms}
      .pulse{position:absolute;left:0;top:0;width:40px;height:40px;margin:-20px;border:2.5px solid #3b82f6;border-radius:50%;opacity:0;background:radial-gradient(circle,rgba(59,130,246,.28) 0%,rgba(79,70,229,.08) 70%,transparent 100%)}
      ${event.badgeCss || ''}
      @media(prefers-reduced-motion:reduce){.arrow{transition:none}.dot{animation:none}}
    </style><div class="pulse"></div><div class="arrow">${event.markup || ''}</div>`
    ;(document.documentElement || document.body)?.appendChild(host)
    pointer = { host, arrow: root.querySelector('.arrow')!, pulse: root.querySelector('.pulse')! }
    state.movoAgentPointer = pointer
  }
  clearTimeout(pointer.timer)
  const now = performance.now()
  const moved = pointer.x !== event.x || pointer.y !== event.y
  if (moved) {
    const matrix = new DOMMatrixReadOnly(getComputedStyle(pointer.arrow).transform)
    const fromX = pointer.x === undefined ? event.x : matrix.m41
    const fromY = pointer.y === undefined ? event.y : matrix.m42
    pointer.motion?.cancel()
    const dx = event.x - fromX
    const dy = event.y - fromY
    const distance = Math.hypot(dx, dy)
    const direction = Math.atan2(dy, dx)
    const turn = pointer.direction === undefined ? 1 : Math.sin(direction - pointer.direction)
    const bend = Math.min(32, distance * 0.09) * (turn < 0 ? -1 : 1)
    // Reuse the incoming event cadence; never wait or delay native input.
    const duration = pointer.lastTime === undefined || matchMedia('(prefers-reduced-motion: reduce)').matches
      ? 0 : Math.min(120, Math.max(0, now - pointer.lastTime))
    const frames = [0, 0.2, 0.4, 0.6, 0.8, 1].map(progress => {
      const arc = Math.sin(Math.PI * progress) * bend
      return { transform: `translate(${fromX + dx * progress - (distance ? dy / distance : 0) * arc}px,${fromY + dy * progress + (distance ? dx / distance : 0) * arc}px)` }
    })
    pointer.arrow.style.transform = `translate(${event.x}px,${event.y}px)`
    pointer.motion = pointer.arrow.animate(frames, { duration, easing: 'cubic-bezier(0.2, 0.65, 0.35, 1)' })
    pointer.x = event.x
    pointer.y = event.y
    pointer.direction = direction
    pointer.lastTime = now
  }
  pointer.arrow.style.opacity = '1'
  if (event.pressed) {
    pointer.pulse.style.transform = `translate(${event.x}px,${event.y}px)`
    pointer.pulse.getAnimations().forEach(animation => animation.cancel())
    pointer.pulse.animate([
      { opacity: 0.9, scale: '0.5' }, { opacity: 0, scale: '1.6' },
    ], { duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 150 : 450 })
  }
  const current = pointer
  pointer.timer = window.setTimeout(() => { current.arrow.style.opacity = '0' }, 3500)
}

export class AgentPointerOverlay {
  private pending: AgentPointerEvent[] = []
  private updating = false

  constructor(private readonly contents: Pick<WebContents, 'isDestroyed' | 'executeJavaScriptInIsolatedWorld'>) {}

  show(params: Record<string, unknown>): void {
    const event = readAgentPointerEvent(params)
    if (!event || this.contents.isDestroyed()) return
    // Coalesce movement while preserving click feedback and input ordering.
    if (!event.pressed && this.pending.length && !this.pending.at(-1)!.pressed) this.pending[this.pending.length - 1] = event
    else this.pending.push(event)
    void this.drain()
  }

  private async drain(): Promise<void> {
    if (this.updating) return
    this.updating = true
    try {
      while (this.pending.length && !this.contents.isDestroyed()) {
        const event = this.pending.shift()!
        try {
          await this.contents.executeJavaScriptInIsolatedWorld(1008, [{
            code: `(${renderPointer.toString()})(${JSON.stringify({
              ...event,
              markup: AGENT_CURSOR_MARKUP,
              badgeCss: AGENT_CURSOR_BADGE_CSS,
              hotspotX: AGENT_CURSOR_HOTSPOT.x,
              hotspotY: AGENT_CURSOR_HOTSPOT.y,
            })})`,
          }])
        } catch {
          // Navigation can replace the document; visual feedback must not fail input.
        }
      }
    } finally {
      this.pending.length = 0
      this.updating = false
    }
  }
}
