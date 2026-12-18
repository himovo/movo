export interface BeforeQuitEvent {
  preventDefault(): void
}

export interface ShutdownApplicationHost {
  on(event: 'before-quit', listener: (event: BeforeQuitEvent) => void): unknown
  off(event: 'before-quit', listener: (event: BeforeQuitEvent) => void): unknown
  quit(): void
}

export interface ApplicationShutdownCoordinator {
  /** Prepare resources for an updater-owned quit without replacing it with app.quit(). */
  prepareForUpdate(): Promise<void>
  dispose(): void
}

type ExitIntent = 'none' | 'application' | 'update'
const DEFAULT_CLEANUP_TIMEOUT_MS = 15_000

class ShutdownCleanupTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Desktop services did not stop within ${timeoutMs} ms; continuing application exit`)
  }
}

/**
 * Coordinates every application exit through one idempotent cleanup pass.
 * Normal quits resume with app.quit(); updater quits are only unblocked so
 * electron-updater can preserve its install-on-exit state.
 */
export function installApplicationShutdownCoordinator(
  application: ShutdownApplicationHost,
  cleanup: () => Promise<void>,
  reportError: (error: unknown) => void = console.error,
  cleanupTimeoutMs = DEFAULT_CLEANUP_TIMEOUT_MS,
): ApplicationShutdownCoordinator {
  let intent: ExitIntent = 'none'
  let cleanupPromise: Promise<void> | null = null
  let exitAllowed = false

  const reportSafely = (error: unknown) => {
    try { reportError(error) } catch { /* Logging must never block application exit. */ }
  }

  const cleanOnce = (): Promise<void> => {
    cleanupPromise ||= Promise.resolve().then(cleanup)
    return cleanupPromise
  }

  const waitForCleanup = async (): Promise<void> => {
    const work = cleanOnce()
    let timer: NodeJS.Timeout | undefined
    try {
      await Promise.race([
        work,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new ShutdownCleanupTimeoutError(cleanupTimeoutMs)), cleanupTimeoutMs)
        }),
      ])
    } catch (error) {
      if (!(error instanceof ShutdownCleanupTimeoutError)) throw error
      reportSafely(error)
      void work.catch(reportSafely)
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  const onBeforeQuit = (event: BeforeQuitEvent) => {
    if (exitAllowed) return
    event.preventDefault()
    // prepareForUpdate owns the eventual quitAndInstall call. Never replace it
    // with app.quit(), otherwise the downloaded update is not installed.
    if (intent === 'update') return
    if (intent === 'application') return
    intent = 'application'
    void waitForCleanup()
      .catch(reportSafely)
      .finally(() => {
        exitAllowed = true
        application.quit()
      })
  }

  application.on('before-quit', onBeforeQuit)

  return {
    async prepareForUpdate() {
      if (intent === 'application') throw new Error('MOVO is already shutting down')
      intent = 'update'
      try {
        await waitForCleanup()
        exitAllowed = true
      } catch (error) {
        intent = 'none'
        cleanupPromise = null
        throw error
      }
    },
    dispose() {
      application.off('before-quit', onBeforeQuit)
    },
  }
}
