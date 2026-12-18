import assert from 'node:assert/strict'
import test from 'node:test'
import { parseDiagramOptions } from '../src/components/chat/charts/chartValidation'
import { themedEchartsOptions } from '../src/components/chat/charts/echartsOptions'
import { diagramFencePending } from '../src/components/chat/charts/diagramFence'
import { legacyChartData } from '../src/components/chat/charts/legacyChartData'

test('ECharts accepts JSON data, not JavaScript or prototype keys', () => {
  assert.equal(parseDiagramOptions('{"series":[{"type":"bar","data":[2]}]}', 'echarts').series[0].data[0], 2)
  for (const source of ['{series:[]}', '{"series":[]}', '{"series":[{"formatter":function(){}}]}', '{"series":[],"__proto__":{}}']) {
    assert.throws(() => parseDiagramOptions(source, 'echarts'))
  }
  assert.throws(() => parseDiagramOptions('x'.repeat(200_001), 'echarts'))
})
test('legacy chart formats and non-numeric table fallback retain their data', () => {
  const compact = parseDiagramOptions('type: bar\nlabels: ["A"]\nvalues: [2]', 'chart')
  assert.deepEqual(legacyChartData(compact, 'bar').datasets[0].data, [2])
  const native = legacyChartData({ data: { labels: ['A'], datasets: [{ data: [4] }] } }, 'bar')
  assert.deepEqual(native.datasets[0].data, [4])
  const table = legacyChartData({ data: [{ label: 'A', value: 'Text' }] }, 'bar')
  assert.equal(table.renderAsTable, true)
  assert.deepEqual(table.tableRows, [['A', 'Text']])
  assert.equal(legacyChartData({ data: { links: [{ source: 'A', target: 'B', value: 3 }] } }, 'sankey').datasets[0].data[0].flow, 3)
})
test('streaming fences wait until closed, including tilde fences', () => {
  assert.equal(diagramFencePending('```', '{"series":', true), true)
  assert.equal(diagramFencePending('```', '```', true), false)
  assert.equal(diagramFencePending('~~~', '~~~~', true), false)
  assert.equal(diagramFencePending('````', '```', true), true)
  assert.equal(diagramFencePending('```', 'partial', false), false)
})
test('theme labels and nested tooltips are readable without mutating source data', () => {
  const options = { xAxis: { axisLabel: { color: '#000' } }, series: [{ data: [2], tooltip: { renderMode: 'html', formatter: '<b>{a}</b>' } }] }
  const dark = themedEchartsOptions(options, true)
  assert.equal(dark.xAxis.axisLabel.color, '#cbd5e1')
  assert.equal(dark.series[0].tooltip.renderMode, 'richText')
  assert.equal(options.series[0].tooltip.renderMode, 'html')
  assert.equal(themedEchartsOptions(options, false).backgroundColor, '#ffffff')
})
