import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import type { EmbeddedBrowserHost } from './embedded_browser_host'
import type { EmbeddedBrowserBounds } from './types'

const CHANNELS = [
  'desktop:embedded-browser-get-state',
  'desktop:embedded-browser-focus-session',
  'desktop:embedded-browser-open',
  'desktop:embedded-browser-close-pane',
  'desktop:embedded-browser-set-bounds',
  'desktop:embedded-browser-navigate',
  'desktop:embedded-browser-go-back',
  'desktop:embedded-browser-go-forward',
  'desktop:embedded-browser-reload',
  'desktop:embedded-browser-new-tab',
  'desktop:embedded-browser-select-tab',
  'desktop:embedded-browser-close-tab',
  'desktop:embedded-browser-clear-profile',
] as const

export function registerEmbeddedBrowserIpc(
  window: BrowserWindow,
  host: EmbeddedBrowserHost,
): () => void {
  const assertSender = (event: IpcMainInvokeEvent): void => {
    if (event.sender !== window.webContents) {
      throw new Error('Unauthorized embedded browser IPC caller')
    }
  }

  ipcMain.handle('desktop:embedded-browser-get-state', (event, sessionId?: string) => {
    assertSender(event)
    return host.getState(sessionId)
  })
  ipcMain.handle('desktop:embedded-browser-focus-session', (event, sessionId: string) => {
    assertSender(event)
    return host.focusSession(sessionId)
  })
  ipcMain.handle(
    'desktop:embedded-browser-open',
    async (event, payload: { sessionId: string; url?: string }) => {
      assertSender(event)
      return await host.openPane(payload.sessionId, payload.url)
    },
  )
  ipcMain.handle('desktop:embedded-browser-close-pane', (event, sessionId: string) => {
    assertSender(event)
    return host.closePane(sessionId)
  })
  ipcMain.handle(
    'desktop:embedded-browser-set-bounds',
    (event, payload: { sessionId: string; bounds: EmbeddedBrowserBounds }) => {
      assertSender(event)
      return host.setBounds(payload.sessionId, payload.bounds)
    },
  )
  ipcMain.handle(
    'desktop:embedded-browser-navigate',
    async (event, payload: { sessionId: string; url: string }) => {
      assertSender(event)
      return await host.navigate(payload.sessionId, payload.url)
    },
  )
  ipcMain.handle('desktop:embedded-browser-go-back', (event, sessionId: string) => {
    assertSender(event)
    return host.goBack(sessionId)
  })
  ipcMain.handle('desktop:embedded-browser-go-forward', (event, sessionId: string) => {
    assertSender(event)
    return host.goForward(sessionId)
  })
  ipcMain.handle('desktop:embedded-browser-reload', (event, sessionId: string) => {
    assertSender(event)
    return host.reload(sessionId)
  })
  ipcMain.handle(
    'desktop:embedded-browser-new-tab',
    async (event, payload: { sessionId: string; url?: string }) => {
      assertSender(event)
      return await host.newTab(payload.sessionId, payload.url)
    },
  )
  ipcMain.handle(
    'desktop:embedded-browser-select-tab',
    (event, payload: { sessionId: string; tabId: string }) => {
      assertSender(event)
      return host.selectTab(payload.sessionId, payload.tabId)
    },
  )
  ipcMain.handle(
    'desktop:embedded-browser-close-tab',
    (event, payload: { sessionId: string; tabId: string }) => {
      assertSender(event)
      return host.closeTab(payload.sessionId, payload.tabId)
    },
  )
  ipcMain.handle('desktop:embedded-browser-clear-profile', async (event) => {
    assertSender(event)
    await host.clearProfileData()
    return { ok: true }
  })

  const unsubscribeState = host.onStateChanged((state) => {
    if (!window.isDestroyed()) {
      window.webContents.send('desktop:embedded-browser-state', state)
    }
  })

  return () => {
    unsubscribeState()
    for (const channel of CHANNELS) {
      ipcMain.removeHandler(channel)
    }
  }
}
