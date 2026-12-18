import { type BrowserWindow, type Session, type WebContents } from 'electron'
import { mkdirSync, rmSync } from 'node:fs'
import { reserveDownloadPath, sanitizeDownloadFilename } from './download_path'

const installedSessions = new WeakSet<Session>()

export function installEmbeddedDownloadHandler(
  browserSession: Session,
  window: BrowserWindow,
  resolveAutoDownloadDir: (contents?: WebContents) => string | null,
): void {
  if (installedSessions.has(browserSession)) return
  installedSessions.add(browserSession)

  browserSession.on('will-download', (_event, item, contents) => {
    const safeName = sanitizeDownloadFilename(
      item.getFilename(),
      item.getContentDisposition?.() || '',
      item.getMimeType?.() || '',
    )
    const autoDir = resolveAutoDownloadDir(contents)
    let reservedAutoPath: string | null = null
    if (autoDir) {
      mkdirSync(autoDir, { recursive: true })
      reservedAutoPath = reserveDownloadPath(autoDir, safeName)
      item.setSavePath(reservedAutoPath)
    }
    // When autoDir is null (manual browsing outside a bound native session),
    // omitting item.setSavePath lets Electron present its built-in non-blocking
    // save dialog without freezing the main process or active CDP sessions.
    item.on('updated', (_updateEvent, state) => {
      if (reservedAutoPath && state === 'interrupted') item.cancel()
    })
    item.once('done', (_doneEvent, state) => {
      if (reservedAutoPath && state !== 'completed') {
        rmSync(reservedAutoPath, { force: true })
      }
      if (!window.isDestroyed()) {
        window.webContents.send('desktop:download-state', {
          filename: safeName,
          path: reservedAutoPath ?? item.getSavePath(),
          state,
        })
      }
    })
  })
}
