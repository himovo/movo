import * as echarts from 'echarts'
import { parseDiagramOptions } from './chartValidation'
import { themedEchartsOptions } from './echartsOptions'
import type { DiagramHandle, DiagramInput } from './types'

export function renderEcharts({ element, source, dark, signal }: DiagramInput): DiagramHandle {
  signal.throwIfAborted()
  const option = parseDiagramOptions(source, 'echarts')
  const chart = echarts.init(element, dark ? 'dark' : undefined, { renderer: 'canvas' })
  try { chart.setOption(themedEchartsOptions(option, dark), { notMerge: true }) }
  catch (error) { chart.dispose(); throw error }
  return {
    resize: () => chart.resize(),
    destroy: () => chart.dispose(),
    image: async () => ({ url: chart.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: dark ? '#111827' : '#fff' }), extension: 'png' }),
  }
}
