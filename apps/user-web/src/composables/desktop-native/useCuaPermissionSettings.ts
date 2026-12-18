import { onScopeDispose, ref } from 'vue'
import {
  hasNativeDesktopAutomation,
  nativeCuaPermissions,
  nativeEmbeddedBrowser,
  type CuaPermissionKind,
  type CuaStatusSnapshot,
} from '../../platform'
import { getLocale } from '../i18n'
import { missingMacCuaPermissions, readCuaPermissionGranted } from './cuaPermissionState'

const POLL_INTERVAL_MS = 2_000
const MAX_POLL_DURATION_MS = 120_000

export function useCuaPermissionSettings() {
  const snapshot = ref<CuaStatusSnapshot | null>(null)
  const loading = ref(false)
  const actionBusy = ref(false)
  const polling = ref(false)
  const needsRestartHint = ref(false)
  const error = ref('')
  const notice = ref('')
  let pollTimer: ReturnType<typeof setInterval> | null = null
  let pollDeadline = 0

  function stopPolling(): void {
    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
    polling.value = false
  }

  function startPolling(): void {
    if (!hasNativeDesktopAutomation()) return
    pollDeadline = Date.now() + MAX_POLL_DURATION_MS
    if (pollTimer) return
    polling.value = true
    pollTimer = setInterval(() => {
      if (Date.now() > pollDeadline) {
        stopPolling()
        return
      }
      void refresh(true).then(() => {
        if (missingMacCuaPermissions(snapshot.value).length === 0) {
          stopPolling()
        }
      })
    }, POLL_INTERVAL_MS)
  }

  onScopeDispose(stopPolling)

  async function refresh(silent = false): Promise<void> {
    if (!hasNativeDesktopAutomation()) return
    if (!silent) {
      loading.value = true
      error.value = ''
    }
    try {
      snapshot.value = await nativeCuaPermissions.status()
    } catch (err) {
      if (!silent) error.value = err instanceof Error ? err.message : String(err)
    } finally {
      if (!silent) loading.value = false
    }
  }

  async function requestPermission(kind: CuaPermissionKind): Promise<void> {
    actionBusy.value = true
    error.value = ''
    try {
      await nativeCuaPermissions.requestPermission(kind, getLocale())
      await refresh()
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err)
    } finally {
      actionBusy.value = false
    }
  }

  async function openSettings(kind: CuaPermissionKind): Promise<void> {
    actionBusy.value = true
    error.value = ''
    try {
      await nativeCuaPermissions.openSettings(kind, getLocale())
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err)
    } finally {
      actionBusy.value = false
    }
  }

  // Register the helper in macOS TCC first, then open the matching System Settings pane
  // and poll automatically until the user flips the switch.
  async function authorizePermission(kind: CuaPermissionKind): Promise<void> {
    actionBusy.value = true
    error.value = ''
    try {
      await nativeCuaPermissions.requestPermission(kind, getLocale()).catch(() => undefined)
      await refresh(true)
      if (!readCuaPermissionGranted(snapshot.value, kind)) {
        await nativeCuaPermissions.openSettings(kind, getLocale())
        if (kind === 'screenRecording') needsRestartHint.value = true
        startPolling()
      }
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err)
    } finally {
      actionBusy.value = false
    }
  }

  async function relaunchApp(): Promise<void> {
    actionBusy.value = true
    error.value = ''
    try {
      await nativeCuaPermissions.relaunchApp()
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err)
    } finally {
      actionBusy.value = false
    }
  }

  async function revokeApp(id: string): Promise<void> {
    actionBusy.value = true
    error.value = ''
    try {
      await nativeCuaPermissions.revokeApp(id)
      await refresh()
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err)
    } finally {
      actionBusy.value = false
    }
  }

  async function retryApp(id: string): Promise<void> {
    actionBusy.value = true
    error.value = ''
    try {
      await nativeCuaPermissions.retryApp(id)
      await refresh()
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err)
    } finally {
      actionBusy.value = false
    }
  }

  async function clearBrowserProfile(doneMessage: string): Promise<void> {
    actionBusy.value = true
    error.value = ''
    notice.value = ''
    try {
      await nativeEmbeddedBrowser.clearProfile()
      notice.value = doneMessage
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err)
    } finally {
      actionBusy.value = false
    }
  }

  return {
    snapshot,
    loading,
    actionBusy,
    polling,
    needsRestartHint,
    error,
    notice,
    refresh,
    requestPermission,
    openSettings,
    authorizePermission,
    relaunchApp,
    startPolling,
    stopPolling,
    revokeApp,
    retryApp,
    clearBrowserProfile,
  }
}
