import type { DshRuntimeLauncher } from './runtime_launcher'
import type { WorkspaceSelectionTrace } from './workspace_selection_trace'

const WORKSPACE_START_TIMEOUT_MS = 45_000

export async function startWorkspaceRuntime(launcher: DshRuntimeLauncher, trace?: WorkspaceSelectionTrace, timeoutMs = WORKSPACE_START_TIMEOUT_MS): Promise<void> {
  let timer: NodeJS.Timeout | undefined
  const stopWatching = trace ? launcher.onStatus(status => {
    trace(`runtime-${status.phase}-attempt-${status.restart_count}`)
  }) : undefined
  try {
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        const status = launcher.status()
        reject(new Error(`DSH Runtime did not become ready within ${Math.round(timeoutMs / 1000)} seconds (phase: ${status.phase}; last error: ${status.last_error || 'none'})`))
      }, timeoutMs)
    })
    const status = await Promise.race([launcher.start(), timeout])
    if (status.phase !== 'ready' || !launcher.connection()) {
      throw new Error(`DSH Runtime could not start: ${status.last_error || status.phase}`)
    }
  } finally {
    if (timer) clearTimeout(timer)
    stopWatching?.()
  }
}
