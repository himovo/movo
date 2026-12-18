import type { BrowserBounds } from '../../shared/contracts'

type ContentSize = readonly [width: number, height: number]

export function rendererBoundsToWindowDip(
  bounds: BrowserBounds,
  zoomFactor: number,
  contentSize: ContentSize,
): BrowserBounds {
  const scale = Number.isFinite(zoomFactor) && zoomFactor > 0 ? zoomFactor : 1
  const [contentWidth, contentHeight] = contentSize
  const x = clamp(Math.round(bounds.x * scale), 0, contentWidth)
  const y = clamp(Math.round(bounds.y * scale), 0, contentHeight)

  return {
    x,
    y,
    width: clamp(Math.round(bounds.width * scale), 0, contentWidth - x),
    height: clamp(Math.round(bounds.height * scale), 0, contentHeight - y),
  }
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value))
}
