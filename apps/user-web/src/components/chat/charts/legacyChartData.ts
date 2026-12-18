/** Normalize historical Chart.js payloads without executing source code. */
export function legacyChartData(payload: any, type: string) {
  let labels: any[]
  let datasets: any[]
  let renderAsTable = false
  let tableRows: Array<[string, string]> = []

  const dataObj = payload.data || payload
  if (dataObj && dataObj.labels && dataObj.datasets) {
    // Chart.js native or semi-native format
    labels = dataObj.labels
    datasets = dataObj.datasets.map((ds: any) => ({
      ...ds,
      borderWidth: ds.borderWidth || 2,
      fill: ds.fill !== undefined ? ds.fill : (type === 'bar'),
    }))
  } else if (type === 'sankey' && payload.data && payload.data.links) {
    const links = payload.data.links || []
    const nodeNames = Array.isArray(payload.data.nodes)
      ? payload.data.nodes.map((n: any) => (n && n.name ? String(n.name) : String(n)))
      : []
    const derivedNames = new Set<string>()
    for (const link of links) {
      if (link.source !== undefined && link.source !== null) derivedNames.add(String(link.source))
      if (link.target !== undefined && link.target !== null) derivedNames.add(String(link.target))
    }
    const allNames = nodeNames.length ? nodeNames : Array.from(derivedNames)
    const nameSet = new Set(allNames)
    labels = allNames
    datasets = [{
      label: payload.title || 'Sankey',
      data: links
        .map((link: any) => ({
          from: String(link.source),
          to: String(link.target),
          flow: link.value ?? link.flow ?? 0
        }))
        .filter((link: any) => nameSet.has(link.from) && nameSet.has(link.to)),
      colorMode: 'gradient',
      colorFrom: '#7aa6ff',
      colorTo: '#7ecf9a',
      borderWidth: 1,
      borderColor: 'rgba(0,0,0,0.08)'
    }]
  } else if (payload.data && Array.isArray(payload.data) && payload.xField && payload.yField) {
    // Array of objects with xField + multiple yField
    const rows = payload.data
    const yFields = Array.isArray(payload.yField) ? payload.yField : [payload.yField]
    labels = rows.map((r: any) => r[payload.xField])
    datasets = yFields.map((field: string, idx: number) => ({
      label: field,
      data: rows.map((r: any) => r[field] ?? 0),
      borderWidth: 2,
      fill: type === 'bar',
    }))
  } else if (payload.data && payload.data.labels && payload.data.values) {
    // Simple format: {data:{labels, values}}
    labels = payload.data.labels
    datasets = [{
      label: payload.title || 'Series 1',
      data: payload.data.values,
      borderWidth: 2,
      fill: type === 'bar',
    }]
  } else if (payload.data && payload.data.values && Array.isArray(payload.data.values) && payload.type === 'pie') {
    // Pie format: {data:{values:[{category, value}]}}
    labels = payload.data.values.map((v: any) => v.category)
    datasets = [{
      label: payload.title || 'Series 1',
      data: payload.data.values.map((v: any) => v.value),
      borderWidth: 1,
    }]
    type = 'pie'
  } else if (payload.data && Array.isArray(payload.data) && type === 'bar' && !payload.xField) {
    // Array rows without explicit xField -> use first key as label, second as value
    const rows = payload.data
    const keys = rows.length ? Object.keys(rows[0]) : []
    const labelKey = keys[0]
    const valueKey = keys[1]
    const values = rows.map((r: any) => r[valueKey])
    const numeric = values.every((v: any) => typeof v === 'number' && !Number.isNaN(v))
    if (!numeric) {
      renderAsTable = true
      tableRows = rows.map((r: any) => [String(r[labelKey] ?? ''), String(r[valueKey] ?? '')])
      labels = []
      datasets = []
    } else {
      labels = rows.map((r: any) => r[labelKey])
      datasets = [{
        label: payload.title || valueKey || 'Series 1',
        data: values,
        borderWidth: 2,
        fill: true,
      }]
    }
  } else if (payload.series && payload.xAxis) {
    // ECharts-like format
    labels = payload.xAxis.data || payload.xAxis
    datasets = (payload.series || []).map((s: any, idx: number) => ({
      label: s.name || `Series ${idx + 1}`,
      data: s.data || [],
      borderWidth: 2,
      fill: type === 'bar',
    }))
  } else if (type === 'scatter' && payload.data && payload.data.datasets) {
    labels = []
    datasets = payload.data.datasets.map((ds: any) => ({
      ...ds,
      borderWidth: ds.borderWidth || 2,
    }))
  } else if (type === 'scatter' && payload.data && payload.xField && payload.yField) {
    // Scatter chart with xField/yField format
    labels = []
    const dataPoints = payload.data
    const seriesField = payload.seriesField

    if (seriesField) {
      // Group by series field
      const grouped = new Map<string, any[]>()
      for (const item of dataPoints) {
        const seriesName = item[seriesField]
        if (!grouped.has(seriesName)) {
          grouped.set(seriesName, [])
        }
        grouped.get(seriesName)!.push({
          x: item[payload.xField],
          y: item[payload.yField]
        })
      }

      datasets = Array.from(grouped.entries()).map(([name, data]) => ({
        label: name,
        data: data,
        borderWidth: 2,
      }))
    } else {
      // Single series
      datasets = [{
        label: payload.title || 'Data',
        data: dataPoints.map((item: any) => ({
          x: item[payload.xField],
          y: item[payload.yField]
        })),
        borderWidth: 2,
      }]
    }
  } else {
    // Simplified format (support labels, xAxis, or x)
    labels = payload.labels || payload.xAxis || payload.x || []
    const series = payload.series || []

    if (series.length === 0 && payload.y) {
      // Fallback for {x, y} format
      datasets = [{
        label: payload.yLabel || payload.title || 'Data',
        data: payload.y,
        borderWidth: 2,
        fill: type === 'bar',
      }]
    } else {
      datasets = series.map((s: any, idx: number) => ({
        label: s.name || `Series ${idx + 1}`,
        data: s.data || [],
        borderWidth: 2,
        fill: type === 'bar',
      }))
    }
  }

  return { labels, datasets, renderAsTable, tableRows }
}
