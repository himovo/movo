export type RunRefreshCallbacks = {
  onQuotaRefresh?: () => void | Promise<void>
  onSessionUpdated?: (sessionId: string) => void | Promise<void>
}

/** Refresh secondary UI after a run without allowing either request to break cleanup. */
export async function refreshAfterRun(
  callbacks: RunRefreshCallbacks,
  sessionId: string | null | undefined,
): Promise<void> {
  const refreshes: Promise<unknown>[] = []
  if (callbacks.onQuotaRefresh) {
    refreshes.push(Promise.resolve().then(() => callbacks.onQuotaRefresh?.()))
  }
  if (sessionId && callbacks.onSessionUpdated) {
    refreshes.push(Promise.resolve().then(() => callbacks.onSessionUpdated?.(sessionId)))
  }
  if (refreshes.length) await Promise.allSettled(refreshes)
}

// Desktop history is persisted on a separate stream. Recheck the specific
// server turn without blocking delivery of its local terminal event.
export async function reconcileFinishedTurn(
  currentRun: () => string | undefined,
  refresh: () => Promise<void>,
  wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)),
) {
  const id = currentRun()
  if (!id) return
  for (const ms of [250, 600, 1200]) {
    await wait(ms)
    if (currentRun() !== id) return
    await refresh()
    if (currentRun() !== id) return
  }
}
