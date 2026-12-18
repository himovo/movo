import type { ExecutionStateV3 } from './model'

// Project the current candidate without committing provisional text to history.
// DSH can still reclassify the same item as commentary before a tool call.
export function streamingAnswer(state: ExecutionStateV3, content: string, live: boolean) {
  if (!live && content) return { text: content }
  for (let i = state.order.length - 1; i >= 0; i--) {
    const item = state.items[state.order[i]]
    if (item.kind !== 'final_answer') continue
    const text = String(item.payload.text ?? '')
    if (item.status === 'completed' && !item.payload.provisional) return { text: text || content }
    if (live && item.status === 'running' && item.payload.provisional && text) {
      return { text, provisionalId: item.id }
    }
    break
  }
  return { text: content }
}
