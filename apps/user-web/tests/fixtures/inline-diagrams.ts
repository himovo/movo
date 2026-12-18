import { createApp, h, ref } from 'vue'
import AssistantMarkdownTree from '../../src/components/chat/AssistantMarkdownTree'
import '../../src/style.css'
import { useLocale } from '../../src/composables/i18n'
import Chart from 'chart.js/auto'
import { getInstanceByDom } from 'echarts'

const content = ref([
  '```mermaid\nflowchart LR\n A[Start] --> B[Done]\n```',
  '```echarts\n{"tooltip":{},"legend":{},"xAxis":{"type":"category","data":["A","B"]},"yAxis":{"type":"value"},"series":[{"name":"Values","type":"bar","data":[2,5]}]}\n```',
  '```chart\n{"type":"bar","labels":["A","B"],"series":[{"name":"S","data":[2,5]}]}\n```',
].join('\n\n'))
const streaming = ref(false)
const app = createApp({ render: () => h(AssistantMarkdownTree, { content: content.value, streaming: streaming.value }) })
app.mount('#diagram-fixture')
Object.assign(window, { diagramHarness: {
  setContent: (source: string, pending = false) => { content.value = source; streaming.value = pending },
  setTheme: (dark: boolean) => document.documentElement.classList.toggle('theme-dark', dark),
  setLocale: (locale: 'en' | 'zh') => { useLocale().setLocale(locale) },
  destroy: () => app.unmount(),
  stats: () => ({
    chartInstances: Object.keys(Chart.instances).length,
    echarts: Array.from(document.querySelectorAll<HTMLElement>('.diagram-echarts')).map(element => {
      const chart = getInstanceByDom(element)
      return chart ? { background: chart.getOption().backgroundColor, width: chart.getWidth() } : null
    }),
  }),
} })
