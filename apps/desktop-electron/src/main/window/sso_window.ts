import { BrowserWindow, ipcMain } from 'electron'
import { randomUUID } from 'node:crypto'
import { installSessionPolicy } from '../security/session_policy'
import { ssoCallback } from './sso_callback'

export function registerSsoWindow(parent: BrowserWindow, uiUrl: string) {
  let cancel: (() => void) | undefined
  parent.webContents.on('did-start-navigation', details => {
    if (details.isMainFrame && !details.isSameDocument) cancel?.()
  })
  parent.once('closed', () => {
    cancel?.()
    ipcMain.removeHandler('desktop:sso')
  })
  ipcMain.handle('desktop:sso', (event, authorizeUrl: string, state: string) => {
    if (event.sender !== parent.webContents || event.senderFrame !== parent.webContents.mainFrame ||
        new URL(event.senderFrame.url).origin !== new URL(uiUrl).origin || cancel) {
      throw new Error('Invalid SSO request')
    }
    const capture = ssoCallback(authorizeUrl, state)
    return new Promise<string | null>((resolve, reject) => {
      const popup = new BrowserWindow({
        parent, modal: true, width: 640, height: 760, autoHideMenuBar: true,
        webPreferences: {
          partition: 'sso-' + randomUUID(), sandbox: true, contextIsolation: true, nodeIntegration: false,
        },
      })
      const contents = popup.webContents
      const session = contents.session
      installSessionPolicy(session)
      contents.setWindowOpenHandler(() => ({ action: 'deny' }))
      session.on('will-download', event => event.preventDefault())
      const timeout = setTimeout(() => finish(''), 300_000)
      let done = false
      function finish(code: string | null) {
        if (done) return
        done = true
        clearTimeout(timeout)
        cancel = undefined
        session.webRequest.onBeforeRequest(null)
        if (!popup.isDestroyed()) popup.destroy()
        if (code === '') reject(new Error('SSO authorization failed'))
        else resolve(code)
      }
      cancel = () => finish(null)
      popup.once('closed', cancel)
      // Intercept redirects before the portal can consume the single-use state.
      session.webRequest.onBeforeRequest((details, respond) => {
        if (details.resourceType !== 'mainFrame') return respond({})
        const code = /^https?:/i.test(details.url) ? capture(details.url) : ''
        respond({ cancel: code !== undefined })
        if (code !== undefined) finish(code)
      })
      contents.on('did-fail-load', (_, error, _description, _url, main) => {
        if (main && error !== -3) finish('')
      })
      void popup.loadURL(authorizeUrl).catch(() => finish(''))
    })
  })
}
