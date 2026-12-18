const mapOption = (value: any, map: (item: any) => any) => Array.isArray(value) ? value.map(map) : value ? map(value) : value

/** Keep interface labels readable while preserving the series palette. */
export function themedEchartsOptions(options: Record<string, any>, dark: boolean) {
  const ink = dark ? '#cbd5e1' : '#475569'
  const border = dark ? '#334155' : '#e2e8f0'
  const tooltip = (item: any) => ({
    ...item, renderMode: 'richText', appendToBody: false,
    backgroundColor: dark ? '#1e293b' : '#fff', borderColor: border,
    textStyle: { ...item?.textStyle, color: ink },
  })
  function visit(item: any): any {
    if (Array.isArray(item)) return item.map(visit)
    if (!item || typeof item !== 'object') return item
    return Object.fromEntries(Object.entries(item).map(([key, value]) => [key,
      key === 'tooltip' ? mapOption(value, tooltip) : visit(value),
    ]))
  }
  const result = visit(options)
  result.backgroundColor = dark ? '#111827' : '#ffffff'
  result.textStyle = { ...result.textStyle, color: ink }
  result.title = mapOption(result.title, item => ({ ...item, textStyle: { ...item.textStyle, color: ink }, subtextStyle: { ...item.subtextStyle, color: ink } }))
  result.legend = mapOption(result.legend, item => ({ ...item, textStyle: { ...item.textStyle, color: ink } }))
  for (const name of ['xAxis', 'yAxis', 'radiusAxis', 'angleAxis']) {
    result[name] = mapOption(result[name], item => ({
      ...item, nameTextStyle: { ...item.nameTextStyle, color: ink },
      axisLabel: { ...item.axisLabel, color: ink },
      axisLine: { ...item.axisLine, lineStyle: { ...item.axisLine?.lineStyle, color: ink } },
      splitLine: { ...item.splitLine, lineStyle: { ...item.splitLine?.lineStyle, color: border } },
    }))
  }
  return result
}
