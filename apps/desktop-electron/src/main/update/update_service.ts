import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, dialog } from 'electron'
import { autoUpdater } from 'electron-updater'
import type { ProgressInfo, UpdateInfo } from 'builder-util-runtime'
import type { DesktopUpdateState } from '../../shared/contracts'
import { launchDownloadedUpdate } from './install_sequence'
import type { DesktopCompatibilityService } from '../compatibility/desktop_compatibility_service'

function packagedUpdateBaseUrl(): string {
  try {
    const release = JSON.parse(readFileSync(join(process.resourcesPath, 'desktop-release.json'), 'utf8'))
    return typeof release.update_base_url === 'string' ? release.update_base_url : ''
  } catch { return '' }
}
const INSTALL_EXIT_TIMEOUT_MS = 30_000

type StateListener = (state: DesktopUpdateState) => void

export interface DesktopUpdateServiceOptions {
  prepareForInstall?: () => Promise<void>
  compatibility?: DesktopCompatibilityService
}

export class DesktopUpdateService {
  private readonly listeners = new Set<StateListener>()
  private automaticCheck = false
  private automaticCheckTimer: NodeJS.Timeout | null = null
  private automaticCheckInterval: NodeJS.Timeout | null = null
  private installExitTimer: NodeJS.Timeout | null = null
  private stateValue: DesktopUpdateState = {
    phase: 'idle',
    current_version: app.getVersion(),
  }

  private readonly prepareForInstall: () => Promise<void>
  private readonly compatibility?: DesktopCompatibilityService
  private readonly onWillQuit = () => this.clearInstallExitTimer()

  constructor(options: DesktopUpdateServiceOptions = {}) {
    this.prepareForInstall = options.prepareForInstall || (async () => {})
    this.compatibility = options.compatibility
    autoUpdater.autoDownload = false
    autoUpdater.autoInstallOnAppQuit = true
    if (!this.feedUrl()) {
      this.patch({ phase: 'disabled', message: 'No update source was configured for this build.' })
      return
    }
    autoUpdater.setFeedURL({
      provider: 'generic',
      url: this.feedUrl(),
    })
    this.bindUpdaterEvents()
    app.on('will-quit', this.onWillQuit)

    if (!app.isPackaged && process.env.MOVO_ENABLE_DEV_UPDATER !== 'true') {
      this.patch({ phase: 'disabled', message: 'Updates are available in packaged builds only.' })
    }
  }

  state(): DesktopUpdateState {
    return { ...this.stateValue }
  }

  onState(listener: StateListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  startAutomaticChecks(initialDelayMs = 5_000, intervalMs = 4 * 60 * 60 * 1_000): void {
    if (this.stateValue.phase === 'disabled') return
    this.stopAutomaticChecks()
    this.automaticCheckTimer = setTimeout(() => { void this.checkAutomatically() }, initialDelayMs)
    this.automaticCheckInterval = setInterval(() => { void this.checkAutomatically() }, intervalMs)
    this.automaticCheckTimer.unref?.()
    this.automaticCheckInterval.unref?.()
  }

  dispose(): void {
    this.stopAutomaticChecks()
    this.clearInstallExitTimer()
    app.off('will-quit', this.onWillQuit)
    this.listeners.clear()
  }

  async check(): Promise<DesktopUpdateState> {
    if (this.stateValue.phase === 'disabled') return this.state()
    if (['checking', 'available', 'downloading', 'downloaded', 'installing'].includes(this.stateValue.phase)) return this.state()
    this.patch({ phase: 'checking', message: undefined })
    try {
      await autoUpdater.checkForUpdates()
    } catch (error) {
      this.fail(error)
    }
    return this.state()
  }

  async download(): Promise<DesktopUpdateState> {
    if (this.stateValue.phase !== 'available') return this.state()
    this.patch({ phase: 'downloading', progress_percent: 0, message: undefined })
    try {
      await autoUpdater.downloadUpdate()
    } catch (error) {
      this.fail(error)
    }
    return this.state()
  }

  async install(): Promise<{ installing: boolean }> {
    if (this.stateValue.phase !== 'downloaded') return { installing: false }
    const result = await dialog.showMessageBox({
      type: 'warning',
      buttons: ['Restart and install', 'Cancel'],
      defaultId: 0,
      cancelId: 1,
      title: 'Install MOVO update',
      message: 'Restart MOVO to install the downloaded update?',
      detail: 'Running tasks and local terminals will be stopped. Save any unfinished work before continuing.',
    })
    if (result.response !== 0) return { installing: false }
    try {
      this.patch({ phase: 'installing', message: undefined })
      const started = await launchDownloadedUpdate(
        process.platform,
        this.prepareForInstall,
        () => autoUpdater.quitAndInstall(false, true),
        () => this.stateValue.phase === 'error',
      )
      if (!started) return { installing: false }
      this.installExitTimer = setTimeout(() => {
        this.installExitTimer = null
        if (this.stateValue.phase === 'installing') {
          this.fail(new Error('MOVO did not exit to install the update. Please restart MOVO and try again.'))
        }
      }, INSTALL_EXIT_TIMEOUT_MS)
      this.installExitTimer.unref?.()
      return { installing: true }
    } catch (error) {
      this.fail(error)
      return { installing: false }
    }
  }

  private feedUrl(): string {
    const base = (process.env.MOVO_UPDATE_BASE_URL || packagedUpdateBaseUrl()).replace(/\/+$/, '')
    return base ? `${base}/${process.platform}/${process.arch}` : ''
  }

  private bindUpdaterEvents(): void {
    autoUpdater.on('checking-for-update', () => this.patch({ phase: 'checking', message: undefined }))
    autoUpdater.on('update-available', (info: UpdateInfo) => {
      this.patch({ phase: 'available', available_version: info.version, message: undefined })
      void this.compatibility?.checkCandidate(info.version, this.feedUrl())
    })
    autoUpdater.on('update-not-available', () => {
      this.patch({ phase: 'not-available', available_version: undefined, message: undefined })
    })
    autoUpdater.on('download-progress', (progress: ProgressInfo) => {
      this.patch({
        phase: 'downloading',
        progress_percent: progress.percent,
        transferred_bytes: progress.transferred,
        total_bytes: progress.total,
        bytes_per_second: progress.bytesPerSecond,
      })
    })
    autoUpdater.on('update-downloaded', info => {
      this.patch({
        phase: 'downloaded',
        available_version: info.version,
        progress_percent: 100,
        message: undefined,
      })
    })
    autoUpdater.on('error', error => this.fail(error))
  }

  private fail(error: unknown): void {
    this.clearInstallExitTimer()
    if (this.automaticCheck) {
      this.patch({ phase: 'idle', message: undefined })
      return
    }
    const message = error instanceof Error ? error.message : String(error)
    this.patch({ phase: 'error', message })
  }

  private async checkAutomatically(): Promise<void> {
    if (!['idle', 'not-available', 'error'].includes(this.stateValue.phase)) return
    this.automaticCheck = true
    try { await this.check() }
    finally { this.automaticCheck = false }
  }

  private stopAutomaticChecks(): void {
    if (this.automaticCheckTimer) clearTimeout(this.automaticCheckTimer)
    if (this.automaticCheckInterval) clearInterval(this.automaticCheckInterval)
    this.automaticCheckTimer = null
    this.automaticCheckInterval = null
  }

  private clearInstallExitTimer(): void {
    if (this.installExitTimer) clearTimeout(this.installExitTimer)
    this.installExitTimer = null
  }

  private patch(next: Partial<DesktopUpdateState>): void {
    this.stateValue = { ...this.stateValue, ...next }
    const snapshot = this.state()
    for (const listener of this.listeners) listener(snapshot)
  }
}
