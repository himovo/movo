import { watch } from 'vue'

interface RevealState {
  sessionId: string
  requestId?: string
  open: boolean
  active: boolean
  enabled: boolean
}

export function useBrowserReveal(read: () => RevealState, reveal: () => void): void {
  const consumed = new Map<string, string>()
  watch(read, (state, previous) => {
    if (!state.active || !state.enabled || !state.open) return
    if (state.requestId !== undefined) {
      if (!state.requestId || consumed.get(state.sessionId) === state.requestId) return
      consumed.set(state.sessionId, state.requestId)
    } else if (previous?.open && previous.active && previous.sessionId === state.sessionId) {
      return
    }
    reveal()
  }, { immediate: true, flush: 'post' })
}
