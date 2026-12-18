import { app, BrowserWindow, Menu, type MenuItemConstructorOptions } from 'electron'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { DesktopCompatibilityService } from '../compatibility/desktop_compatibility_service'
import type { SettingsStore } from '../settings/store'

type Labels = Record<'about' | 'desktop' | 'frontend' | 'backend' | 'released' | 'unavailable' | 'unconfigured' | 'untagged' | 'copyright', string>

function labelsFor(language: 'zh' | 'en'): Labels {
  const path = resolve(app.getAppPath(), 'assets/about-locales.json')
  return (JSON.parse(readFileSync(path, 'utf8')) as Record<'zh' | 'en', Labels>)[language]
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character] || character)
}

function identity(version: string, revision: string, labels: Labels): string {
  if (version) return version
  return revision ? `${labels.untagged} ${revision.slice(0, 12)}` : labels.unavailable
}

export function installAboutMenu(parent: BrowserWindow, settings: SettingsStore, compatibility: DesktopCompatibilityService): { show: () => void; dispose: () => void; label: string } {
  let aboutWindow: BrowserWindow | null = null
  const open = async () => {
    if (aboutWindow && !aboutWindow.isDestroyed()) { aboutWindow.focus(); return }
    const language = settings.get().language === 'en' ? 'en' : 'zh'
    const labels = labelsFor(language)
    const state = await compatibility.refresh()
    const release = compatibility.releaseIdentity()
    const backend = !settings.get().backend_url.trim() ? labels.unconfigured
      : state.current.level === 'unavailable' ? labels.unavailable
      : release.backend ? identity(release.backend.source_version, release.backend.source_revision, labels) : labels.unavailable
    const frontend = identity(release.frontend.source_version, release.frontend.source_revision, labels)
    let logo = ''
    try {
      const path = app.isPackaged
        ? resolve(process.resourcesPath, 'user-web/movo-logo.png')
        : resolve(process.env.MOVO_SOURCE_DIR || resolve(app.getAppPath(), '../../..', 'movo'), 'apps/user-web/public/movo-logo.png')
      logo = `data:image/png;base64,${readFileSync(path).toString('base64')}`
    } catch { /* Keep the dialog usable when the optional logo is absent. */ }
    const rows = [
      [labels.desktop, app.getVersion()],
      [labels.frontend, frontend],
      [labels.backend, backend],
      ...(release.frontend.built_at ? [[labels.released, new Date(release.frontend.built_at).toLocaleDateString(language === 'zh' ? 'zh-CN' : 'en-US')]] : []),
    ].map(([label, value]) => `<div class="row"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`).join('')
    const html = `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><title>${escapeHtml(labels.about)}</title><style>
      :root{color-scheme:light dark;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
      *{box-sizing:border-box}body{margin:0;background:#f9fafc;color:#172033;text-align:center}
      main{padding:45px 38px 32px}.logo{width:88px;height:88px;object-fit:contain;margin:0 auto 12px}
      h1{font-size:27px;letter-spacing:.01em;margin:4px 0 22px}.details{max-width:390px;margin:auto;text-align:left}
      .row{display:flex;justify-content:space-between;gap:16px;padding:11px 0;border-bottom:1px solid #e5eaf1;font-size:14px}
      .row span{color:#66748b}.row strong{font-weight:600;text-align:right;overflow-wrap:anywhere}
      footer{margin-top:28px;color:#758195;font-size:12px}@media(prefers-color-scheme:dark){body{background:#151b28;color:#f1f5fb}.row{border-color:#343d4d}.row span,footer{color:#aab5c8}}
    </style></head><body><main>${logo ? `<img class="logo" src="${logo}" alt="MOVO">` : ''}<h1>MOVO</h1><div class="details">${rows}</div><footer>${escapeHtml(labels.copyright)}</footer></main></body></html>`
    aboutWindow = new BrowserWindow({
      parent, width: 480, height: 430, minWidth: 420, minHeight: 390,
      title: labels.about, resizable: false, maximizable: false, fullscreenable: false,
      backgroundColor: '#f9fafc',
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    })
    aboutWindow.setMenu(null)
    aboutWindow.once('closed', () => { aboutWindow = null })
    await aboutWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
  }
  if (process.platform === 'darwin') {
    const labels = labelsFor(settings.get().language === 'en' ? 'en' : 'zh')
    const template: MenuItemConstructorOptions[] = [
      { label: 'MOVO', submenu: [
        { label: labels.about, click: () => { void open() } },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' },
        { type: 'separator' }, { role: 'quit' },
      ] },
      { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' },
    ]
    Menu.setApplicationMenu(Menu.buildFromTemplate(template))
  }
  return {
    show: () => { void open().catch(error => console.error('[desktop] About window failed', error)) },
    dispose: () => { if (aboutWindow && !aboutWindow.isDestroyed()) aboutWindow.close() },
    label: labelsFor(settings.get().language === 'en' ? 'en' : 'zh').about,
  }
}
