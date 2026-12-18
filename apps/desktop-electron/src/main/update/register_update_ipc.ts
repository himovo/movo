import type { BrowserWindow } from 'electron'
import { ipcMain } from 'electron'
import type { DesktopUpdateService } from './update_service'

export function registerDesktopUpdateIpc(window: BrowserWindow, updates: DesktopUpdateService): () => void {
  ipcMain.handle('desktop:update-state', () => updates.state())
  ipcMain.handle('desktop:update-check', () => updates.check())
  ipcMain.handle('desktop:update-download', () => updates.download())
  ipcMain.handle('desktop:update-install', () => updates.install())

  return updates.onState(state => {
    if (!window.isDestroyed()) window.webContents.send('desktop:update-state', state)
  })
}
