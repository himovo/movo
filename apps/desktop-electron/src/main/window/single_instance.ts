interface SingleInstanceApplication {
  requestSingleInstanceLock(): boolean
  quit(): void
  on(event: 'second-instance', listener: () => void): unknown
  off(event: 'second-instance', listener: () => void): unknown
}

interface FocusableWindow {
  focus(): void
  isDestroyed(): boolean
  isMinimized(): boolean
  restore(): void
  show(): void
}

export interface SingleInstanceGuard {
  acquired: boolean
  dispose(): void
}

/** Prevents a second Windows desktop process from owning the shared DSH store. */
export function installWindowsSingleInstanceGuard(
  application: SingleInstanceApplication,
  currentWindow: () => FocusableWindow | null,
  platform = process.platform,
): SingleInstanceGuard {
  if (platform !== 'win32') return { acquired: true, dispose: () => {} }
  if (!application.requestSingleInstanceLock()) {
    application.quit()
    return { acquired: false, dispose: () => {} }
  }

  const focusPrimaryWindow = () => {
    const window = currentWindow()
    if (!window || window.isDestroyed()) return
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
  }
  application.on('second-instance', focusPrimaryWindow)
  return {
    acquired: true,
    dispose: () => application.off('second-instance', focusPrimaryWindow),
  }
}
