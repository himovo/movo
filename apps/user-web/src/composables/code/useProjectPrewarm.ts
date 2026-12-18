import { watch } from 'vue'
import { capabilities, prewarmDshWorkspace } from '../../platform'

export function useProjectPrewarm(workspace: () => string | undefined, model: () => string) {
  if (!capabilities.codeExecution) return
  watch([workspace, model], ([id, modelId], _, cleanup) => {
    if (!id || !modelId) return
    // Wait for rapid model switches to settle. Sending never waits for this timer.
    const timer = setTimeout(() => {
      void prewarmDshWorkspace(id, modelId).catch(() => {
        // Foreground preparation retries with the current identity and surfaces any failure.
      })
    }, 300)
    cleanup(() => clearTimeout(timer))
  }, { immediate: true })
}
