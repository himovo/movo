import {
  session,
  shell,
  type BrowserWindowConstructorOptions,
  type HandlerDetails,
  type Session,
  type WebContents,
  type WebPreferences,
} from 'electron'
import { resolve } from 'node:path'
import { isAllowedEmbeddedUrl, isExternalHttpUrl } from './url_policy'

const BROWSER_DIALOG_PRELOAD_ID = 'movo-browser-dialogs'

export type AdoptablePopupOptions = BrowserWindowConstructorOptions & { webContents?: WebContents }

export function browserDialogPreloadPath(): string {
  return resolve(__dirname, '../../preload/browser_dialogs.js')
}

export function ensureEmbeddedBrowserPreload(browserSession: Session): void {
  const filePath = browserDialogPreloadPath()
  const existing = browserSession.getPreloadScripts().find((item) => item.id === BROWSER_DIALOG_PRELOAD_ID)
  if (existing && existing.filePath === filePath && existing.type === 'frame') return
  if (existing) browserSession.unregisterPreloadScript(BROWSER_DIALOG_PRELOAD_ID)
  browserSession.registerPreloadScript({
    id: BROWSER_DIALOG_PRELOAD_ID,
    type: 'frame',
    filePath,
  })
}

export function buildEmbeddedWebPreferences(
  partition: string,
  overrides?: WebPreferences,
): WebPreferences {
  ensureEmbeddedBrowserPreload(session.fromPartition(partition))
  const { preload: _ignoredPreload, ...rest } = overrides ?? {}
  return {
    ...rest,
    partition,
    contextIsolation: true,
    nodeIntegration: false,
    nodeIntegrationInSubFrames: true,
    sandbox: true,
    webSecurity: true,
    backgroundThrottling: false,
  }
}

export function installTabNavigationPolicy(
  contents: WebContents,
  partition: string,
  onAdoptPopup?: (details: HandlerDetails, options: AdoptablePopupOptions) => WebContents,
): void {
  contents.on('will-navigate', (event, targetUrl) => {
    if (isAllowedEmbeddedUrl(targetUrl)) return
    event.preventDefault()
    if (isExternalHttpUrl(targetUrl)) void shell.openExternal(targetUrl)
  })
  contents.setWindowOpenHandler((details) => {
    if (!isAllowedEmbeddedUrl(details.url)) {
      if (isExternalHttpUrl(details.url)) void shell.openExternal(details.url)
      return { action: 'deny' }
    }
    const overrideBrowserWindowOptions: BrowserWindowConstructorOptions = {
      width: 1024,
      height: 768,
      webPreferences: buildEmbeddedWebPreferences(partition),
    }
    if (onAdoptPopup) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions,
        createWindow: (opts) => onAdoptPopup(details, opts),
      }
    }
    return { action: 'allow', overrideBrowserWindowOptions }
  })
}

export async function waitForPopupSettlement(
  contents: WebContents,
  needsSettlement: () => boolean,
  onSettled: () => void,
  timeoutMs: number,
): Promise<void> {
  if (!needsSettlement()) {
    onSettled()
    return
  }
  await new Promise<void>((resolvePromise) => {
    let done = false
    const finish = () => {
      if (done) return
      done = true
      onSettled()
      clearTimeout(timer)
      contents.off('did-navigate', check)
      contents.off('did-stop-loading', check)
      contents.off('did-fail-load', finish)
      contents.off('render-process-gone', finish)
      resolvePromise()
    }
    const check = () => {
      if (!needsSettlement()) finish()
    }
    const timer = setTimeout(finish, timeoutMs)
    contents.on('did-navigate', check)
    contents.on('did-stop-loading', check)
    contents.on('did-fail-load', finish)
    contents.on('render-process-gone', finish)
    check()
  })
}
