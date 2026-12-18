import Chart from 'chart.js/auto'
import { SankeyController, Flow } from 'chartjs-chart-sankey'
import { legacyChartData } from './legacyChartData'
import { parseDiagramOptions } from './chartValidation'
import type { DiagramHandle, DiagramInput } from './types'

Chart.register(SankeyController, Flow)
export function renderChartjs({ element, source, dark, signal }: DiagramInput): DiagramHandle {
  signal.throwIfAborted()
  const payload = parseDiagramOptions(source, 'chart')
  const type = String(payload.type || 'line').toLowerCase().replace(/^column$/, 'bar')
  if (!['bar', 'line', 'pie', 'scatter', 'sankey'].includes(type)) throw new Error('Unsupported legacy chart type')
  const { labels, datasets, renderAsTable, tableRows } = legacyChartData(payload, type)
  if (renderAsTable) {
    const table = document.createElement('table')
    for (const values of tableRows) {
      const row = table.insertRow()
      values.forEach(value => { row.insertCell().textContent = value })
    }
    element.append(table)
    return { resize() {}, destroy: () => table.remove(), image: async () => { throw new Error('Table export is unavailable') } }
  }
  if (!datasets.length || !datasets.some((item: any) => Array.isArray(item.data) && item.data.length)) throw new Error('Chart has no data')
  const ink = dark ? '#cbd5e1' : '#475569'
  const grid = dark ? '#334155' : '#e2e8f0'
  const canvas = document.createElement('canvas')
  element.append(canvas)
  const options = payload.options || {}
  const axes = Object.fromEntries(Object.entries(options.scales || { x: {}, y: {} }).map(([key, value]: [string, any]) => [key, {
    ...value, ticks: { ...value.ticks, color: ink }, grid: { ...value.grid, color: grid },
    title: { ...value.title, color: ink },
  }]))
  let chart: Chart
  try {
    chart = new Chart(canvas, {
      type: type as any, data: { labels, datasets },
      options: {
        ...options, responsive: true, maintainAspectRatio: false, color: ink,
        ...(type === 'sankey' ? { parsing: { from: 'from', to: 'to', flow: 'flow' } as any } : {}),
        ...(['line', 'bar', 'scatter'].includes(type) ? { scales: axes } : {}),
        plugins: { ...options.plugins, legend: { ...options.plugins?.legend, labels: { ...options.plugins?.legend?.labels, color: ink } } },
      },
    })
  } catch (error) { Chart.getChart(canvas)?.destroy(); canvas.remove(); throw error }
  return {
    resize: () => chart.resize(), destroy: () => { chart.destroy(); canvas.remove() },
    image: async () => ({ url: chart.toBase64Image(), extension: 'png' }),
  }
}
