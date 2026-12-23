import { registerSsoWindow } from './window/sso_window'
import { windowsRepairDialog } from './dsh/windows_repair_dialog'
import { ProjectCatalog } from './dsh/project_catalog'
import { app, ipcMain, session, type BrowserWindow } from 'electron'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { DshRuntimeLauncher } from './dsh/runtime_launcher'
import { ElectronDshRuntimeProcessFactory } from './dsh/electron_runtime_process'
import { DesktopRuntimeProfileClient } from './dsh/desktop_profile_client'
import { DesktopCodeRuntime } from './dsh/desktop_code_runtime'
import { DeviceIdentityStore } from './dsh/device_identity'
import { registerDshWorkspaceIpc } from './dsh/workspace_ipc'
import { useDevelopmentBackend } from './settings/development_backend'
import { ProjectTerminalManager } from './dsh/project_terminal_manager'
import { DesktopBindingClient } from './dsh/desktop_binding_client'
import { WorktreeProvisioner } from './dsh/worktree_provisioner'
import { TaskChangeTracker } from './dsh/task_change_tracker'
import { isDshRuntimeSmokeMode, runDshRuntimeElectronSmoke } from './dsh/runtime_electron_smoke'
import { bootstrapNativeAutomation } from './dsh/native_session/bootstrap_native_automation'
import { registerIpc } from './ipc/register'
import { installSessionPolicy } from './security/session_policy'
import { SettingsStore } from './settings/store'
import { UiServer } from './ui/server'
import { PluginUiRelay } from './ui/plugin_ui_relay'
import { createMainWindow, preloadPath } from './window/create_window'
import { installApplicationWindowLifecycle } from './window/application_lifecycle'
import { installApplicationShutdownCoordinator } from './window/application_shutdown'
import { installWindowsSingleInstanceGuard } from './window/single_instance'
import { installWindowsDesktopTheme } from './window/windows_desktop_theme'
import { installWindowsDevOutputGuard } from './window/windows_dev_output_guard'
import { DesktopUpdateService } from './update/update_service'
import { registerDesktopUpdateIpc } from './update/register_update_ipc'
import { DesktopCompatibilityService } from './compatibility/desktop_compatibility_service'
import { registerCompatibilityIpc } from './compatibility/register_compatibility_ipc'
import { installAboutMenu } from './window/about_window'

const dshRuntimeSmokeMode = isDshRuntimeSmokeMode()
if (process.platform === 'win32' && !app.isPackaged) installWindowsDevOutputGuard()
let mainWindow: BrowserWindow | null = null
const singleInstance = dshRuntimeSmokeMode
  ? { acquired: true, dispose: () => {} }
  : installWindowsSingleInstanceGuard(app, () => mainWindow)

if (!singleInstance.acquired) {
  // The primary Windows instance receives the second-instance event and is focused.
} else if (dshRuntimeSmokeMode) {
  void runDshRuntimeElectronSmoke().then(() => app.quit(), error => {
    console.error('[desktop] DSH Runtime smoke failed', error)
    app.exit(1)
  })
} else void app.whenReady().then(async () => {
  const settings = new SettingsStore()
  await settings.load()
  const distRoot = resolve(__dirname, '..')
  const developmentIcon = app.isPackaged
    ? undefined
    : resolve(app.getAppPath(), 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png')
  if (process.platform === 'darwin' && developmentIcon) app.dock?.setIcon(developmentIcon)
  let uiServer: UiServer | null = null
  let uiUrl = process.env.MOVO_DEV_SERVER_URL || ''
  if (!uiUrl) {
    const uiRoot = app.isPackaged
      ? resolve(process.resourcesPath, 'user-web')
      : resolve(
          process.env.MOVO_SOURCE_DIR || resolve(app.getAppPath(), '../..'),
          'apps/user-web/dist',
        )
    uiServer = new UiServer(uiRoot, settings)
    uiUrl = await uiServer.start()
  }
  const developmentBackendUrl = process.env.MOVO_DEV_BACKEND_URL
    || (process.env.DSH_RUNTIME_HOST_URL && /^http:\/\/(?:127\.0\.0\.1|localhost):3000\/?$/.test(uiUrl)
      ? `http://127.0.0.1:${process.env.BACKEND_PORT || '8000'}`
      : '')
  if (!app.isPackaged && developmentBackendUrl) {
    await useDevelopmentBackend(settings, uiUrl, developmentBackendUrl, process.env.MOVO_DEV_SERVICE_URL)
  }

  const pluginUiRelay = new PluginUiRelay(settings)
  await pluginUiRelay.start(uiUrl)

  const window = createMainWindow(preloadPath(distRoot, 'index'), developmentIcon)
  const stopWindowsTheme = process.platform === 'win32'
    ? installWindowsDesktopTheme(
        window.webContents,
        ['windows-polish-theme.css']
          .map(name => readFileSync(resolve(app.getAppPath(), 'assets', name), 'utf8'))
          .join('\n'),
      )
    : () => {}
  mainWindow = window
  registerSsoWindow(window, uiUrl)
  ipcMain.handle('desktop:plugin-ui-relay', (event, url: string) => {
    if (event.sender !== window.webContents) throw new Error('Invalid plugin UI caller')
    return pluginUiRelay.register(url)
  })
  window.once('closed', () => { mainWindow = null })
  const windowLifecycle = installApplicationWindowLifecycle(app, window)
  installSessionPolicy(session.fromPartition('persist:movo-internal'))

  const dshRuntime = new DshRuntimeLauncher({
    startupTimeoutMs: process.platform === 'win32' ? 120_000 : 90_000,
    storageRoot: resolve(app.getPath('userData'), 'dsh-runtime', 'storage'),
    controlRoot: resolve(app.getPath('userData'), 'dsh-runtime', 'control'),
    processFactory: new ElectronDshRuntimeProcessFactory(),
  })
  const deviceIdentity = new DeviceIdentityStore(resolve(app.getPath('userData'), 'dsh-runtime', 'device-id'))
  const worktrees = new WorktreeProvisioner(resolve(app.getPath('userData'), 'dsh-runtime', 'worktrees'))
  const catalog = new ProjectCatalog(resolve(app.getPath('userData'), 'dsh-runtime'),
    () => settings.get(), () => deviceIdentity.get(), path => worktrees.managesPath(path))
  const desktopCodeRuntime = new DesktopCodeRuntime(
    dshRuntime,
    new DesktopRuntimeProfileClient(settings),
    deviceIdentity,
    undefined,
    new DesktopBindingClient(settings, deviceIdentity),
    worktrees,
    () => settings.get().timezone,
    new TaskChangeTracker(resolve(app.getPath('userData'), 'dsh-runtime', 'task-changes')),
    undefined, catalog,
    process.platform === 'win32' ? windowsRepairDialog(window, () => settings.get().language) : undefined,
  )
  const projectTerminals = new ProjectTerminalManager(sessionId => desktopCodeRuntime.workspaceRoot(sessionId))
  const clearProjectAccountState = registerDshWorkspaceIpc(window, desktopCodeRuntime, projectTerminals, catalog)
  const nativeAutomation = await bootstrapNativeAutomation({
    window,
    settings,
    dshRuntime,
    deviceIdentity,
  })
  const clearAllDesktopAccountState = () => {
    clearProjectAccountState()
    nativeAutomation.clearAccountState()
  }
  const compatibility = new DesktopCompatibilityService(settings)
  const aboutMenu = installAboutMenu(window, settings, compatibility)
  const stopCompatibilityEvents = registerCompatibilityIpc(window, compatibility)
  void compatibility.refresh()
  registerIpc(
    window,
    settings,
    nativeAutomation.embeddedBrowser,
    dshRuntime,
    clearAllDesktopAccountState,
    compatibility,
    aboutMenu.show,
    aboutMenu.label,
  )

  let stopUpdateEvents = () => {}
  let stopUpdateSystem = () => {}
  const shutdown = installApplicationShutdownCoordinator(app, async () => {
    projectTerminals.closeAll()
    const services: Array<[string, () => Promise<unknown>]> = [
      ['native automation', () => nativeAutomation.stop()],
      ['DSH runtime', () => dshRuntime.stop()],
      ['UI server', async () => { await uiServer?.close() }],
      ['plugin UI relay', () => pluginUiRelay.close()],
    ]
    const results = await Promise.allSettled(services.map(([, stop]) => stop()))
    const errors: unknown[] = results.flatMap((result, index) => result.status === 'rejected'
      ? [{ service: services[index]?.[0], error: result.reason }]
      : [])
    windowLifecycle.dispose()
    singleInstance.dispose()
    ipcMain.removeHandler('desktop:plugin-ui-relay')
    stopWindowsTheme()
    aboutMenu.dispose()
    if (errors.length) console.error('[desktop] one or more services failed to stop cleanly', errors)
  }, error => console.error('[desktop] shutdown cleanup failed', error))

  const updates = new DesktopUpdateService({ prepareForInstall: () => shutdown.prepareForUpdate(), compatibility })
  stopUpdateSystem = () => updates.dispose()
  stopUpdateEvents = registerDesktopUpdateIpc(window, updates)
  app.once('will-quit', () => {
    stopCompatibilityEvents()
    stopUpdateEvents()
    stopUpdateSystem()
  })

  window.webContents.setWindowOpenHandler((details) => {
    void nativeAutomation.embeddedBrowser.openPane('', details.url)
    return { action: 'deny' }
  })

  await window.loadURL(uiUrl)
  updates.startAutomaticChecks()
  await dshRuntime.start().catch((error) => console.error('[desktop] DSH Runtime start failed', error))
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
