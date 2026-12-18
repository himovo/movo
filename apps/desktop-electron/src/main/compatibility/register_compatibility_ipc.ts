import { ipcMain, type BrowserWindow } from 'electron'
import type { DesktopCompatibilityService } from './desktop_compatibility_service'

export function registerCompatibilityIpc(window: BrowserWindow, compatibility: DesktopCompatibilityService): () => void {
  ipcMain.handle('desktop:compatibility-state', () => compatibility.state())
  ipcMain.handle('desktop:compatibility-check', () => compatibility.refresh())
  return compatibility.onState(state => {
    if (!window.isDestroyed()) window.webContents.send('desktop:compatibility-state', state)
  })
}
