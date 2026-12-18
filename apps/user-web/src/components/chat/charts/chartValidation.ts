import { parseChartPayload } from '../chartPayload'
import type { DiagramKind } from './types'

/** JSON only: never evaluate model-provided functions or object expressions. */
export function parseDiagramOptions(source: string, kind: Exclude<DiagramKind, 'mermaid'>): Record<string, any> {
  if (source.length > 200_000) throw new Error('Diagram payload is too large')
  let value: unknown
  try { value = JSON.parse(source) } catch {
    if (kind === 'echarts') throw new Error('ECharts requires valid JSON')
    value = parseChartPayload(source)
  }
  let nodes = 0
  function check(item: unknown, depth = 0): void {
    if (++nodes > 30_000 || depth > 30) throw new Error('Diagram payload is too complex')
    if (!item || typeof item !== 'object') return
    for (const [key, child] of Object.entries(item)) {
      if (['__proto__', 'prototype', 'constructor'].includes(key)) throw new Error('Invalid diagram property')
      check(child, depth + 1)
    }
  }
  check(value)
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a diagram object')
  const options = value as Record<string, any>
  if (kind === 'echarts' && (!options.series || (Array.isArray(options.series) && !options.series.length))) {
    throw new Error('ECharts requires at least one series')
  }
  return options
}
