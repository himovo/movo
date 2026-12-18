import { nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch, type Ref } from 'vue'
import type { DiagramHandle, DiagramKind } from './types'

interface Props { source: string; kind: DiagramKind; pending: boolean }
export function useDiagramRenderer(props: Props, target: Ref<HTMLElement | null>) {
  const dark = ref(document.documentElement.classList.contains('theme-dark'))
  const loading = ref(false)
  const failed = ref(false)
  const handle = shallowRef<DiagramHandle | null>(null)
  let controller: AbortController | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let observer: ResizeObserver | undefined
  let themeObserver: MutationObserver | undefined
  let stopped = false
  const dispose = () => {
    controller?.abort()
    handle.value?.destroy()
    handle.value = null
    target.value?.replaceChildren()
  }
  async function draw() {
    dispose()
    failed.value = false
    if (stopped || props.pending || !target.value || !target.value.clientWidth) { loading.value = false; return }
    const current = controller = new AbortController()
    const surface = document.createElement('div')
    surface.className = `diagram-surface diagram-${props.kind}`
    target.value.append(surface)
    const input = { element: surface, source: props.source, dark: dark.value, signal: current.signal }
    loading.value = true
    try {
      const result = props.kind === 'mermaid'
        ? await (await import('./mermaidAdapter')).renderMermaid(input)
        : props.kind === 'echarts'
          ? (await import('./echartsAdapter')).renderEcharts(input)
          : (await import('./chartjsAdapter')).renderChartjs(input)
      if (current.signal.aborted) result.destroy()
      else handle.value = result
    } catch {
      if (!current.signal.aborted) { surface.remove(); failed.value = true }
    } finally {
      if (!current.signal.aborted) loading.value = false
    }
  }
  function schedule() {
    clearTimeout(timer)
    dispose()
    failed.value = false
    loading.value = !props.pending
    timer = setTimeout(() => { void draw() }, 100)
  }
  watch(() => [props.source, props.kind, props.pending, dark.value], schedule, { flush: 'post' })
  onMounted(async () => {
    themeObserver = new MutationObserver(() => { dark.value = document.documentElement.classList.contains('theme-dark') })
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    await nextTick()
    if (stopped) return
    observer = new ResizeObserver(() => {
      if (handle.value) handle.value.resize()
      else if (!loading.value && !failed.value && !props.pending) schedule()
    })
    if (target.value) observer.observe(target.value)
    schedule()
  })
  onBeforeUnmount(() => {
    stopped = true
    clearTimeout(timer)
    themeObserver?.disconnect()
    observer?.disconnect()
    dispose()
  })
  return { loading, failed, handle, retry: schedule }
}
