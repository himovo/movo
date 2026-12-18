import {
  WebContentsView,
  nativeTheme,
  type HandlerDetails,
  type WebContents,
} from 'electron'
import { AgentPointerOverlay } from './agent_pointer'
import { createElectronDebuggerPort } from './debugger_port'
import { logFrameProcessDiagnostics } from './frame_process_diagnostics'
import { TabDialogController, type DialogEventListener } from './tab_dialog_controller'
import {
  buildEmbeddedWebPreferences,
  installTabNavigationPolicy,
  waitForPopupSettlement,
  type AdoptablePopupOptions,
} from './tab_navigation_policy'
import type {
  EmbeddedBrowserBounds,
  EmbeddedBrowserTabSummary,
  TabDebuggerPort,
  TabTargetDriver,
} from './types'
import { isAllowedEmbeddedUrl, normalizeEmbeddedNavigationUrl } from './url_policy'

export type { AdoptablePopupOptions } from './tab_navigation_policy'

export interface TabSlotCallbacks {
  onStateChanged: () => void
  onActivateFromAgent: (tabId: string) => void
  onAdoptPopup?: (details: HandlerDetails, options: AdoptablePopupOptions) => WebContents
}

export class EmbeddedTabSlot implements TabTargetDriver {
  openerTargetId?: string
  readonly view: WebContentsView
  private loading = false
  private crashedReason: string | null = null
  private unresponsive = false
  private initialLoad: Promise<void> | null = null
  private awaitingPopupSettlement = false
  private readonly destroyedListeners = new Set<() => void>()
  private readonly crashedListeners = new Set<(reason: string) => void>()
  private readonly port: TabDebuggerPort
  private readonly agentPointer: AgentPointerOverlay
  private readonly dialogs: TabDialogController

  constructor(
    readonly targetId: string,
    private readonly partition: string,
    private readonly callbacks: TabSlotCallbacks,
    popupOptions?: AdoptablePopupOptions,
  ) {
    this.view = popupOptions?.webContents
      ? new WebContentsView(popupOptions)
      : new WebContentsView({
          webPreferences: buildEmbeddedWebPreferences(partition, popupOptions?.webPreferences),
        })

    if (popupOptions?.webContents) {
      this.initialLoad = Promise.resolve()
      this.awaitingPopupSettlement = true
    }

    const darkBlank = process.platform === 'win32' && nativeTheme.shouldUseDarkColors
    this.view.setBackgroundColor(darkBlank ? '#111b2b' : '#ffffff')
    this.port = createElectronDebuggerPort(this.view.webContents)
    this.dialogs = new TabDialogController(this.view.webContents, this.port)
    this.agentPointer = new AgentPointerOverlay(this.view.webContents)
    installTabNavigationPolicy(this.view.webContents, this.partition, this.callbacks.onAdoptPopup)
    this.installLifecycleListeners()
  }

  url(): string { return this.isDestroyed() ? 'about:blank' : (this.view.webContents.getURL() || 'about:blank') }
  title(): string { return this.isDestroyed() ? '' : (this.view.webContents.getTitle() || '') }
  isLoading(): boolean { return this.loading }
  isCrashed(): boolean { return this.crashedReason !== null }
  isUnresponsive(): boolean { return this.unresponsive }
  isDestroyed(): boolean { return this.view.webContents.isDestroyed() }
  canGoBack(): boolean { return !this.isDestroyed() && this.view.webContents.navigationHistory.canGoBack() }
  canGoForward(): boolean { return !this.isDestroyed() && this.view.webContents.navigationHistory.canGoForward() }
  debuggerPort(): TabDebuggerPort { return this.port }

  summary(active: boolean): EmbeddedBrowserTabSummary {
    return {
      id: this.targetId,
      url: this.url(),
      title: this.title(),
      loading: this.loading,
      active,
      crashed: this.isCrashed(),
      unresponsive: this.unresponsive,
    }
  }

  setBounds(bounds: EmbeddedBrowserBounds): void {
    if (!this.isDestroyed()) this.view.setBounds(bounds)
  }

  async ensureReady(timeoutMs = 2_000): Promise<void> {
    if (!this.initialLoad) {
      this.initialLoad = this.view.webContents.loadURL('about:blank').then(() => undefined, () => undefined)
    }
    await this.initialLoad
    if (!this.awaitingPopupSettlement) return
    await waitForPopupSettlement(
      this.view.webContents,
      () => this.needsPopupSettlement(),
      () => { this.awaitingPopupSettlement = false },
      timeoutMs,
    )
  }

  async navigate(rawUrl: string): Promise<void> {
    const normalized = normalizeEmbeddedNavigationUrl(rawUrl)
    if (!isAllowedEmbeddedUrl(normalized)) {
      throw new Error(`Unsupported embedded browser URL: ${rawUrl}`)
    }
    await this.ensureReady()
    await this.view.webContents.loadURL(normalized)
  }

  goBack(): void { if (this.canGoBack()) this.view.webContents.navigationHistory.goBack() }
  goForward(): void { if (this.canGoForward()) this.view.webContents.navigationHistory.goForward() }
  reload(): void { if (!this.isDestroyed()) this.view.webContents.reload() }
  activateFromAgent(): void { this.callbacks.onActivateFromAgent(this.targetId) }
  showAgentPointer(params: Record<string, unknown>): void { this.agentPointer.show(params) }
  respondToNativeDialog(accepted: boolean, promptText = ''): boolean { return this.dialogs.respond(accepted, promptText) }
  cancelPendingDialogs(): void { this.dialogs.cancelPending() }
  onDialogEvent(listener: DialogEventListener): () => void { return this.dialogs.onDialogEvent(listener) }

  onRendererCrashed(listener: (reason: string) => void): () => void {
    this.crashedListeners.add(listener)
    return () => this.crashedListeners.delete(listener)
  }

  onDestroyed(listener: () => void): () => void {
    this.destroyedListeners.add(listener)
    return () => this.destroyedListeners.delete(listener)
  }

  destroy(): void {
    if (this.isDestroyed()) return
    try {
      if (this.port.isAttached()) this.port.detach()
    } catch {
      // Ignore detach failures on teardown.
    }
    ;(this.view.webContents as WebContents & { close?: () => void }).close?.()
  }

  private needsPopupSettlement(): boolean {
    if (this.isDestroyed()) return false
    const current = this.view.webContents.getURL()
    return this.awaitingPopupSettlement && (this.loading || !current || current === 'about:blank')
  }

  private installLifecycleListeners(): void {
    const contents = this.view.webContents
    const notify = () => this.callbacks.onStateChanged()
    contents.on('did-start-loading', () => {
      this.loading = true
      this.crashedReason = null
      this.unresponsive = false
      notify()
    })
    contents.on('did-stop-loading', () => {
      this.loading = false
      logFrameProcessDiagnostics(contents, this.targetId)
      notify()
    })
    contents.on('did-navigate', () => { this.crashedReason = null; notify() })
    contents.on('did-navigate-in-page', notify)
    contents.on('page-title-updated', notify)
    contents.on('unresponsive', () => { this.unresponsive = true; notify() })
    contents.on('responsive', () => { this.unresponsive = false; notify() })
    contents.on('render-process-gone', (_event, details) => {
      this.loading = false
      this.unresponsive = false
      this.dialogs.cancelPending()
      if (details.reason !== 'clean-exit') {
        this.crashedReason = details.reason
        for (const listener of [...this.crashedListeners]) listener(details.reason)
      }
      notify()
    })
    contents.once('destroyed', () => {
      this.dialogs.dispose()
      this.crashedListeners.clear()
      for (const listener of [...this.destroyedListeners]) listener()
      this.destroyedListeners.clear()
    })
  }
}
