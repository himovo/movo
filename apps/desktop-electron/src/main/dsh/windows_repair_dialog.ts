import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { app, dialog, type BrowserWindow } from 'electron'
import { repairSelectedFile } from './windows_file_repair'
import { createProjectRepair } from './windows_project_repair'

type Labels = Record<'selectFile' | 'inherit' | 'fileDetail' | 'fileReady' | 'fileFailed' | 'title' | 'detail' | 'allow' | 'cancel' | 'ready' | 'failed', string>

function labels(language: 'zh' | 'en'): Labels {
  const file = resolve(app.getAppPath(), 'assets/windows-repair-locales.json')
  const messages = JSON.parse(readFileSync(file, 'utf8'))
  return messages[language] ?? messages.en
}

export function windowsRepairDialog(window: BrowserWindow, language: () => 'zh' | 'en') {
  let picking = false
  async function fileDenied(resolveRoot: () => Promise<string>) {
    if (picking || window.isDestroyed() || process.platform !== 'win32') return
    picking = true
    try {
      const t = labels(language())
      const root = await resolveRoot()
      const ask = await dialog.showMessageBox(window, {
        type: 'warning', message: t.selectFile, detail: root,
        buttons: [t.cancel, t.selectFile], defaultId: 0, cancelId: 0,
      })
      if (ask.response !== 1 || window.isDestroyed()) return
      const selection = await dialog.showOpenDialog(window, {
        title: t.selectFile, defaultPath: root, properties: ['openFile'],
      })
      if (selection.canceled || !selection.filePaths.length || window.isDestroyed()) return
      let cancelled = false
      const ok = await repairSelectedFile(resolveRoot, selection.filePaths[0], async file => {
        const choice = await dialog.showMessageBox(window, {
          type: 'warning', message: file, detail: t.fileDetail,
          buttons: [t.cancel, t.inherit], defaultId: 0, cancelId: 0,
        })
        cancelled = choice.response !== 1
        return !cancelled && !window.isDestroyed()
      }).catch(() => false)
      if (!cancelled && !window.isDestroyed()) await dialog.showMessageBox(window, {
        type: ok ? 'info' : 'warning', message: ok ? t.fileReady : t.fileFailed,
      })
    } finally { picking = false }
  }
  return Object.assign(createProjectRepair({
    async confirm(root, preflight) {
      if (window.isDestroyed()) return false
      const t = labels(language())
      const choice = await dialog.showMessageBox(window, {
        type: 'warning', message: preflight ? root : t.title, detail: preflight ? t.detail : root + '\n\n' + t.detail,
        buttons: [t.cancel, t.allow], cancelId: 0, defaultId: 0, noLink: true,
      })
      return choice.response === 1 && !window.isDestroyed()
    },
    async notify(root, verified) {
      if (window.isDestroyed()) return
      const t = labels(language())
      await dialog.showMessageBox(window, {
        type: verified ? 'info' : 'warning', message: verified ? t.ready : t.failed, detail: root,
      })
    },
  }), { fileDenied })
}
