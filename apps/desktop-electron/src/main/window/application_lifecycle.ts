export interface ApplicationLifecycleHost {
  on(event: 'activate' | 'before-quit', listener: () => void): unknown
  off(event: 'activate' | 'before-quit', listener: () => void): unknown
}

export interface WindowCloseEvent {
  preventDefault(): void
}

export interface WindowLifecycleHost {
  on(event: 'close', listener: (event: WindowCloseEvent) => void): unknown
  off(event: 'close', listener: (event: WindowCloseEvent) => void): unknown
  focus(): void
  hide(): void
  isDestroyed(): boolean
  isMinimized(): boolean
  restore(): void
  show(): void
}

export interface ApplicationWindowLifecycle {
  dispose(): void
}

/**
 * Keep the macOS application alive when its main window is closed and restore
 * that same window when the user activates MOVO again from the Dock or Finder.
 */
export function installApplicationWindowLifecycle(
  application: ApplicationLifecycleHost,
  window: WindowLifecycleHost,
  platform = process.platform,
): ApplicationWindowLifecycle {
  let quitting = false

  const onBeforeQuit = () => {
    quitting = true
  }
  const onClose = (event: WindowCloseEvent) => {
    if (platform !== 'darwin' || quitting) return
    event.preventDefault()
    window.hide()
  }
  const onActivate = () => {
    if (window.isDestroyed()) return
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
  }

  application.on('before-quit', onBeforeQuit)
  application.on('activate', onActivate)
  window.on('close', onClose)

  return {
    dispose() {
      application.off('before-quit', onBeforeQuit)
      application.off('activate', onActivate)
      window.off('close', onClose)
    },
  }
}
