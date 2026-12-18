import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import type { BrowserPurpose, Settings } from '../../shared/contracts'
import type { DshRuntimeLauncher } from '../dsh/runtime_launcher'
import type { EmbeddedBrowserHost } from '../embedded_browser/embedded_browser_host'
import { isExternalHttpUrl } from '../embedded_browser/url_policy'
import type { SettingsStore } from '../settings/store'
import { connectEnterpriseServer } from '../settings/enterprise_connection'
import { registerWindowsTitlebarMenu } from '../window/windows_titlebar_menu'
import { accountBoundaryChanged } from '../settings/account_boundary'
import type { DesktopCompatibilityService } from '../compatibility/desktop_compatibility_service'

function classifyResourcePurpose(raw: string): BrowserPurpose | 'external' {
  try {
    const url = new URL(raw)
    const configuredAdmin = process.env.VITE_ADMIN_WEB_URL
    if (configuredAdmin && url.origin === new URL(configuredAdmin).origin) return 'internal'
    if (url.searchParams.has('sso_token')) return 'internal'
    return url.protocol === 'http:' || url.protocol === 'https:' ? 'preview' : 'external'
  } catch {
    return 'external'
  }
}

export function registerIpc(
  window: BrowserWindow,
  settings: SettingsStore,
  embeddedBrowser: EmbeddedBrowserHost,
  dshRuntime: DshRuntimeLauncher,
  clearProjectAccountState: () => void,
  compatibility?: DesktopCompatibilityService,
  showAbout?: () => void,
  aboutLabel?: string,
): void {
  registerWindowsTitlebarMenu(window, showAbout, aboutLabel)

  ipcMain.handle('desktop:settings-get', () => settings.get())
  ipcMain.handle('desktop:settings-update', async (_event, next: Settings) => {
    const boundaryChanged = accountBoundaryChanged(settings.get(), next)
    if (boundaryChanged) {
      clearProjectAccountState()
      await dshRuntime.stop()
    }
    const saved = await settings.update(next)
    if (boundaryChanged) void compatibility?.refresh()
    return saved
  })
  ipcMain.handle('desktop:enterprise-connect', async (_event, address: string) => {
    clearProjectAccountState()
    await dshRuntime.stop()
    const result = await connectEnterpriseServer(address, settings)
    await compatibility?.refresh()
    return result
  })

  ipcMain.handle('desktop:dsh-runtime-status', () => dshRuntime.status())
  ipcMain.handle('desktop:dsh-runtime-start', () => dshRuntime.start())
  ipcMain.handle('desktop:dsh-runtime-stop', () => dshRuntime.stop())
  ipcMain.handle('desktop:dsh-runtime-restart', () => dshRuntime.restart())
  ipcMain.handle('desktop:dsh-runtime-diagnostics', () => dshRuntime.diagnostics())
  dshRuntime.onStatus(status => {
    if (!window.isDestroyed()) window.webContents.send('desktop:dsh-runtime-status', status)
  })

  ipcMain.handle('desktop:resource-open', async (_event, url: string, requested?: BrowserPurpose | 'external') => {
    const purpose = requested || classifyResourcePurpose(url)
    if (purpose === 'external') {
      if (isExternalHttpUrl(url)) void shell.openExternal(url)
    } else {
      await embeddedBrowser.openPane('', url)
    }
  })

  ipcMain.handle('desktop:save-bytes', async (_event, filename: string, bytes: Uint8Array) => {
    const result = await dialog.showSaveDialog(window, {
      defaultPath: join(app.getPath('downloads'), safeFilename(filename)),
    })
    if (result.canceled || !result.filePath) return { saved: false }
    await writeFile(result.filePath, Buffer.from(bytes))
    return { saved: true, path: result.filePath }
  })

  ipcMain.handle('desktop:show-item', (_event, path: string) => shell.showItemInFolder(path))
}

function safeFilename(filename: string): string {
  return filename.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 180) || 'download'
}
