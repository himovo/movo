import type { DshNativeEvent } from '../../../shared/contracts'

export interface DesktopPointerMove {
  x: number
  y: number
  pressed: boolean
}

interface TrackedWindowBounds {
  x: number
  y: number
  width: number
  height: number
  pixelWidth?: number
  pixelHeight?: number
}

const PRESSED_METHODS = new Set(['click', 'performAction', 'invoke', 'drag'])
const PASSIVE_METHODS = new Set(['getCapabilities', 'listApps', 'findApps', 'getApp'])

export class CuaPointerTracker {
  private readonly windows = new Map<number, TrackedWindowBounds>()
  private readonly appLastWindow = new Map<string, number>()
  private readonly seenCursors = new Map<string, number>()

  constructor(
    private readonly onMove: (move: DesktopPointerMove) => void,
    private readonly onHide: () => void,
  ) {}

  clear(): void {
    this.windows.clear()
    this.appLastWindow.clear()
    this.seenCursors.clear()
    this.onHide()
  }

  accept(sessionId: string, native: DshNativeEvent, isLive = true): void {
    const lastCursor = this.seenCursors.get(sessionId) ?? -1
    if (typeof native.cursor === 'number' && native.cursor <= lastCursor) return
    if (typeof native.cursor === 'number') this.seenCursors.set(sessionId, native.cursor)

    if (native.nativeType === 'turn/end') {
      if (isLive) this.onHide()
      return
    }
    const data = native.data as Record<string, unknown> | undefined
    if (!data || data.name !== 'cua') return

    if (native.nativeType === 'tool/ptc-dispatch' || native.nativeType === 'tool/code-dispatch') {
      this.ingestResult(data)
      return
    }
    if (isLive && (native.nativeType === 'tool/ptc-dispatch-start' || native.nativeType === 'tool/code-dispatch-start')) {
      this.emitFromCall(data.arguments)
    }
  }

  private emitFromCall(rawArgs: unknown): void {
    const parsed = parseObject(rawArgs)
    const method = String(parsed?.method || '')
    if (!method || PASSIVE_METHODS.has(method)) return
    const params = parseObject(parsed?.params) ?? {}
    const windowId = resolveWindowId(params, this.appLastWindow)
    const win = windowId !== undefined ? this.windows.get(windowId) : undefined

    if (typeof params.x === 'number' && typeof params.y === 'number' && Number.isFinite(params.x) && Number.isFinite(params.y)) {
      const point = mapCoordinateToScreen(params.x, params.y, params.relative === true, win)
      this.onMove({ x: point.x, y: point.y, pressed: PRESSED_METHODS.has(method) })
      return
    }
    if (!win) return

    const anchorX = win.x + win.width * 0.5
    const anchorY = method === 'performAction' ? win.y + win.height * 0.62 : win.y + win.height * 0.45
    this.onMove({ x: Math.round(anchorX), y: Math.round(anchorY), pressed: PRESSED_METHODS.has(method) })
  }

  private ingestResult(data: Record<string, unknown>): void {
    const args = parseObject(data.arguments)
    const params = parseObject(args?.params)
    const appHandle = typeof params?.appHandle === 'string' ? params.appHandle : undefined
    const content = Array.isArray(data.content) ? data.content : []
    for (const block of content) {
      const text = typeof (block as Record<string, unknown>)?.text === 'string'
        ? String((block as Record<string, unknown>).text)
        : ''
      if (!text.startsWith('{') && !text.startsWith('[')) continue
      const payload = parseJson(text)
      if (!payload) continue
      this.recordBoundsFromPayload(payload, appHandle)
    }
  }

  private recordBoundsFromPayload(payload: unknown, appHandle?: string): void {
    if (Array.isArray(payload)) {
      for (const item of payload) this.recordSingleWindow(item, appHandle)
      return
    }
    if (!payload || typeof payload !== 'object') return
    const obj = payload as Record<string, unknown>
    if (Array.isArray(obj.windows)) {
      for (const item of obj.windows) this.recordSingleWindow(item, appHandle)
    }
    this.recordSingleWindow(obj, appHandle)
  }

  private recordSingleWindow(raw: unknown, appHandle?: string): void {
    if (!raw || typeof raw !== 'object') return
    const item = raw as Record<string, unknown>
    const windowId = typeof item.windowId === 'number' ? item.windowId : undefined
    const bounds = parseObject(item.bounds)
    if (windowId === undefined || !bounds) return
    const { x, y, width, height } = bounds
    if (
      typeof x !== 'number' || typeof y !== 'number'
      || typeof width !== 'number' || typeof height !== 'number'
      || width <= 0 || height <= 0
    ) return
    const prev = this.windows.get(windowId)
    this.windows.set(windowId, {
      x,
      y,
      width,
      height,
      pixelWidth: typeof item.pixelWidth === 'number' ? item.pixelWidth : prev?.pixelWidth,
      pixelHeight: typeof item.pixelHeight === 'number' ? item.pixelHeight : prev?.pixelHeight,
    })
    if (appHandle && item.isOnScreen !== false) {
      this.appLastWindow.set(appHandle, windowId)
    }
  }
}

function resolveWindowId(params: Record<string, unknown>, appLastWindow: Map<string, number>): number | undefined {
  if (typeof params.windowId === 'number') return params.windowId
  if (typeof params.appHandle === 'string') return appLastWindow.get(params.appHandle)
  return undefined
}

function mapCoordinateToScreen(
  x: number,
  y: number,
  relative: boolean,
  win?: TrackedWindowBounds,
): { x: number; y: number } {
  if (!win) return { x: Math.round(x), y: Math.round(y) }
  if (relative) {
    return { x: Math.round(win.x + x * win.width), y: Math.round(win.y + y * win.height) }
  }
  if (win.pixelWidth && win.pixelHeight && win.pixelWidth > 0 && win.pixelHeight > 0) {
    return {
      x: Math.round(win.x + (x / win.pixelWidth) * win.width),
      y: Math.round(win.y + (y / win.pixelHeight) * win.height),
    }
  }
  return { x: Math.round(win.x + x), y: Math.round(win.y + y) }
}

function parseObject(value: unknown): Record<string, unknown> | null {
  if (typeof value === 'string') {
    const parsed = parseJson(value)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  }
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}
