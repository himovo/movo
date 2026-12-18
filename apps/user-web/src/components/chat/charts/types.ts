export type DiagramKind = 'mermaid' | 'echarts' | 'chart'
export interface DiagramHandle {
  resize(): void
  destroy(): void
  image(): Promise<{ url: string; extension: 'png' | 'svg' }>
}
export interface DiagramInput {
  element: HTMLElement
  source: string
  dark: boolean
  signal: AbortSignal
}
