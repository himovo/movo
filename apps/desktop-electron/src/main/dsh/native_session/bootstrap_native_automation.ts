import { app, session, type BrowserWindow } from 'electron'
import { resolve } from 'node:path'
import { CdpBrowserServer } from '../../embedded_browser/cdp_browser_server'
import {
  EMBEDDED_BROWSER_PARTITION,
  EmbeddedBrowserHost,
} from '../../embedded_browser/embedded_browser_host'
import { registerEmbeddedBrowserIpc } from '../../embedded_browser/embedded_browser_ipc'
import { installSessionPolicy } from '../../security/session_policy'
import type { SettingsStore } from '../../settings/store'
import { DesktopBindingClient } from '../desktop_binding_client'
import { DesktopRuntimeProfileClient } from '../desktop_profile_client'
import type { DeviceIdentityStore } from '../device_identity'
import { DshRuntimeApiClient } from '../runtime_api_client'
import type { DshRuntimeLauncher } from '../runtime_launcher'
import { locateMacCuaHelperExecutable } from './cua_helper_locator'
import { CuaPermissionService } from './cua_permission_service'
import { CuaPointerTracker } from './cua_pointer_tracker'
import { DesktopNativeRuntime } from './desktop_native_runtime'
import { DesktopPointerOverlay } from './desktop_pointer_overlay'
import { NativeBindingAdapter } from './native_binding_adapter'
import { NativeRuntimePool } from './native_runtime_pool'
import { registerNativeSessionIpc } from './native_session_ipc'
import { SessionSandboxRegistry } from './session_sandbox_dir'

export interface NativeAutomationSubsystem {
  embeddedBrowser: EmbeddedBrowserHost
  clearAccountState: () => void
  stop: () => Promise<void>
}

export async function bootstrapNativeAutomation(params: {
  window: BrowserWindow
  settings: SettingsStore
  dshRuntime: DshRuntimeLauncher
  deviceIdentity: DeviceIdentityStore
}): Promise<NativeAutomationSubsystem> {
  const { window, settings, dshRuntime, deviceIdentity } = params
  installSessionPolicy(session.fromPartition(EMBEDDED_BROWSER_PARTITION))

  const embeddedBrowser = new EmbeddedBrowserHost(window)
  const cdpServer = new CdpBrowserServer(embeddedBrowser)
  const cdpEndpoint = await cdpServer.start()

  const sandboxes = new SessionSandboxRegistry(
    resolve(app.getPath('userData'), 'dsh-runtime', 'native-session-sandboxes'),
    resolve(app.getPath('userData'), 'dsh-runtime', 'storage'),
  )
  embeddedBrowser.setSessionDownloadResolver((sessionKey) => sandboxes.downloadsDir(sessionKey))

  const api = new DshRuntimeApiClient(() => dshRuntime.connection())
  const profiles = new DesktopRuntimeProfileClient(settings)
  const cuaHelperPath = locateMacCuaHelperExecutable()
  const pool = new NativeRuntimePool(
    dshRuntime,
    profiles,
    deviceIdentity,
    api,
    () => ({
      browserCdpBaseUrl: cdpEndpoint.baseUrl,
      browserCdpToken: cdpEndpoint.token,
      enableCua: process.platform === 'darwin' || process.platform === 'win32',
      cuaHelperPath,
    }),
    resolve(app.getPath('userData'), 'dsh-runtime', 'storage'),
  )

  const desktopPointer = new DesktopPointerOverlay()
  const cuaPointerTracker = new CuaPointerTracker(
    (move) => desktopPointer.show(move),
    () => desktopPointer.hide(),
  )
  const nativeBindings = new NativeBindingAdapter(settings, deviceIdentity)
  const turnBindings = new DesktopBindingClient(settings, deviceIdentity)
  const nativeRuntime = new DesktopNativeRuntime(
    pool,
    profiles,
    api,
    sandboxes,
    nativeBindings,
    turnBindings,
    () => settings.get().timezone,
    (kernelSessionId, conversationId) => {
      if (conversationId) embeddedBrowser.aliasSession(conversationId, kernelSessionId)
      void embeddedBrowser.openPane(kernelSessionId, undefined, true)
    },
    (conversationId, kernelSessionId) => {
      embeddedBrowser.aliasSession(conversationId, kernelSessionId)
    },
    (kernelSessionId, native, isLive) => {
      cuaPointerTracker.accept(kernelSessionId, native, isLive)
    },
  )

  const cuaPermissions = new CuaPermissionService(
    api,
    (modelId) => nativeRuntime.ensureRuntimeId(modelId),
    () => settings.get().language || 'en',
  )

  const disposeBrowserIpc = registerEmbeddedBrowserIpc(window, embeddedBrowser)
  const disposeSessionIpc = registerNativeSessionIpc(window, nativeRuntime, cuaPermissions)

  return {
    embeddedBrowser,
    clearAccountState: () => {
      cuaPointerTracker.clear()
      nativeRuntime.clearAccountState()
    },
    stop: async () => {
      cuaPointerTracker.clear()
      desktopPointer.dispose()
      disposeSessionIpc()
      disposeBrowserIpc()
      await cdpServer.close()
      embeddedBrowser.destroy()
    },
  }
}
