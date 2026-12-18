import { computed } from 'vue'
import type { ChatRuntimePane, RuntimeMessage } from '../useChatRuntimeStore'

// Keep pending messages out of persisted history and live event reconciliation.
// The real turn takes over atomically when beginExternalTurn sets pane.running.
export function usePendingDesktopTurn(pane: () => ChatRuntimePane, preparing: () => string | undefined) {
  const pending = computed(() => {
    const text = preparing()
    if (text === undefined || pane().running) return null
    const prefix = `pending-${pane().key}`
    return [
      { _id: prefix + '-user', role: 'user', content: text },
      { _id: prefix + '-assistant', role: 'assistant', content: '' },
    ] satisfies RuntimeMessage[]
  })
  const messages = computed(() => pending.value
    ? [...pane().messages, ...pending.value]
    : pane().messages)
  const running = computed(() => pane().running || Boolean(pending.value))
  return { messages, running }
}
