import { BrowserWindow } from 'electron'
import { join } from 'node:path'
import { windowChromeOptions } from './window_chrome'

export function createMainWindow(preload: string, icon?: string): BrowserWindow {
  const window = new BrowserWindow({
    title: 'MOVO',
    icon,
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    show: false,
    backgroundColor: '#ffffff',
    ...windowChromeOptions(),
    webPreferences: {
      preload,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  })
  window.webContents.on('preload-error', (_event, path, error) => {
    console.error('[desktop] preload failed', path, error.message)
  })
  window.once('ready-to-show', () => window.show())
  return window
}

export function preloadPath(root: string, name: 'index'): string {
  return join(root, 'preload', `${name}.js`)
}
