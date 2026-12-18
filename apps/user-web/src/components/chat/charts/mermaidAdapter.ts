import mermaid from 'mermaid'
import { sanitizeMermaid } from '../../../utils/assistantMarkdown'
import type { DiagramHandle, DiagramInput } from './types'

let queue: Promise<unknown> = Promise.resolve()
let sequence = 0

/** Mermaid configuration is global; serialize renders across messages/themes. */
export async function renderMermaid(input: DiagramInput): Promise<DiagramHandle> {
  const task = queue.catch(() => {}).then(async () => {
    input.signal.throwIfAborted()
    mermaid.initialize({
      startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true,
      theme: input.dark ? 'dark' : 'default', maxTextSize: 50_000, maxEdges: 500,
      flowchart: { htmlLabels: false },
    })
    const { svg } = await mermaid.render(`movo-diagram-${++sequence}`, sanitizeMermaid(input.source))
    input.signal.throwIfAborted()
    input.element.innerHTML = svg
    return {
      resize() {},
      destroy: () => input.element.replaceChildren(),
      image: async () => ({ url: URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })), extension: 'svg' as const }),
    }
  })
  queue = task.then(() => {}, () => {})
  return task
}
