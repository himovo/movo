import { session, type BrowserWindow, type WebContents, type WebContentsView } from 'electron'
import { installEmbeddedDownloadHandler } from './embedded_download_handler'
import { canRevealPage } from './url_policy'
import { SessionKeyAliasMap } from './session_key_alias'
import { SessionTabGroup } from './session_tab_group'
import { ensureEmbeddedBrowserPreload } from './tab_navigation_policy'
import {
  emptyEmbeddedBrowserState,
  type EmbeddedBrowserBounds,
  type EmbeddedBrowserCdpProvider,
  type EmbeddedBrowserSessionState,
  type SessionTargetEvents,
  type TabTargetDriver,
} from './types'

export const EMBEDDED_BROWSER_PARTITION = 'persist:movo-dsh-browser'
export class EmbeddedBrowserHost implements EmbeddedBrowserCdpProvider {
  private readonly groups = new Map<string, SessionTabGroup>()
  private readonly aliases = new SessionKeyAliasMap()
  private readonly stateListeners = new Set<(state: EmbeddedBrowserSessionState) => void>()
  private focusedSessionId = 'default'
  private mountedView: WebContentsView | null = null
  private downloadResolver?: (sessionId: string) => string | null
  constructor(private readonly window: BrowserWindow) {
    const browserSession = session.fromPartition(EMBEDDED_BROWSER_PARTITION)
    ensureEmbeddedBrowserPreload(browserSession)
    installEmbeddedDownloadHandler(
      browserSession,
      this.window,
      (contents) => this.resolveDownloadDir(contents),
    )
  }

  setSessionDownloadResolver(resolver: (sessionId: string) => string | null): void {
    this.downloadResolver = resolver
  }

  aliasSession(aliasId: string, canonicalSessionId: string): void {
    const canonical = this.aliases.alias(aliasId, canonicalSessionId)
    if (this.aliases.resolve(this.focusedSessionId, 'default') === canonical) {
      this.focusedSessionId = canonical
    }
    this.syncAndBroadcast(canonical)
  }

  onStateChanged(listener: (state: EmbeddedBrowserSessionState) => void): () => void {
    this.stateListeners.add(listener)
    return () => this.stateListeners.delete(listener)
  }

  focusSession(sessionId: string): EmbeddedBrowserSessionState {
    const normalized = this.aliases.resolve(sessionId, this.focusedSessionId)
    this.focusedSessionId = normalized
    this.syncMountedView()
    const state = this.getState(normalized)
    this.emitState(state)
    return state
  }

  getState(sessionId?: string): EmbeddedBrowserSessionState {
    const key = this.aliases.resolve(sessionId, this.focusedSessionId)
    const group = this.groups.get(key)
    return { ...(group ? group.state(key === this.focusedSessionId) : emptyEmbeddedBrowserState(key)),
      sessionAliases: this.aliases.keysFor(key) }
  }

  revealActivePage(sessionId: string): boolean {
    const key = this.aliases.resolve(sessionId, this.focusedSessionId)
    const group = this.groups.get(key)
    const slot = group?.activeSlot()
    if (!group || !slot || slot.isCrashed() || slot.isUnresponsive() || !canRevealPage(slot.url())) return false
    group.requestReveal()
    group.setOpen(true)
    return true
  }

  async openPane(sessionId: string, url?: string): Promise<EmbeddedBrowserSessionState> {
    const key = this.aliases.resolve(sessionId, this.focusedSessionId)
    this.focusedSessionId = key
    const group = this.ensureGroup(key)
    group.setOpen(true)
    const slot = group.activeSlot() ?? (await group.createTab('about:blank', true))
    if (url && url.trim()) await slot.navigate(url)
    else await slot.ensureReady()
    this.syncAndBroadcast(key)
    return this.getState(key)
  }

  closePane(sessionId: string): EmbeddedBrowserSessionState {
    const key = this.aliases.resolve(sessionId, this.focusedSessionId)
    this.groups.get(key)?.setOpen(false)
    this.syncAndBroadcast(key)
    return this.getState(key)
  }

  setBounds(sessionId: string, bounds: EmbeddedBrowserBounds): EmbeddedBrowserSessionState {
    const key = this.aliases.resolve(sessionId, this.focusedSessionId)
    this.focusedSessionId = key
    this.ensureGroup(key).setBounds(bounds)
    this.syncMountedView()
    return this.getState(key)
  }

  async navigate(sessionId: string, url: string): Promise<EmbeddedBrowserSessionState> {
    return await this.openPane(sessionId, url)
  }
  goBack(sessionId: string): EmbeddedBrowserSessionState {
    const key = this.aliases.resolve(sessionId, this.focusedSessionId)
    this.groups.get(key)?.activeSlot()?.goBack()
    return this.getState(key)
  }
  goForward(sessionId: string): EmbeddedBrowserSessionState {
    const key = this.aliases.resolve(sessionId, this.focusedSessionId)
    this.groups.get(key)?.activeSlot()?.goForward()
    return this.getState(key)
  }
  reload(sessionId: string): EmbeddedBrowserSessionState {
    const key = this.aliases.resolve(sessionId, this.focusedSessionId)
    this.groups.get(key)?.activeSlot()?.reload()
    return this.getState(key)
  }
  async newTab(sessionId: string, url = 'about:blank'): Promise<EmbeddedBrowserSessionState> {
    const key = this.aliases.resolve(sessionId, this.focusedSessionId)
    this.focusedSessionId = key
    const group = this.ensureGroup(key)
    // Opening an empty group would provision a second, implicit blank tab.
    await group.createTab(url, true)
    group.setOpen(true)
    this.syncAndBroadcast(key)
    return this.getState(key)
  }
  selectTab(sessionId: string, tabId: string): EmbeddedBrowserSessionState {
    const key = this.aliases.resolve(sessionId, this.focusedSessionId)
    this.groups.get(key)?.setOpen(true)
    this.groups.get(key)?.selectTab(tabId)
    this.syncAndBroadcast(key)
    return this.getState(key)
  }
  closeTab(sessionId: string, tabId: string): EmbeddedBrowserSessionState {
    const key = this.aliases.resolve(sessionId, this.focusedSessionId)
    this.groups.get(key)?.closeTab(tabId)
    this.syncAndBroadcast(key)
    return this.getState(key)
  }

  destroySession(sessionId: string): void {
    const key = this.aliases.resolve(sessionId, this.focusedSessionId)
    const group = this.groups.get(key)
    if (!group) return
    this.groups.delete(key)
    group.destroy()
    this.syncMountedView()
  }

  async clearProfileData(): Promise<void> {
    const browserSession = session.fromPartition(EMBEDDED_BROWSER_PARTITION)
    await browserSession.clearStorageData()
    await browserSession.clearCache()
  }

  destroy(): void {
    this.unmountCurrentView()
    for (const group of this.groups.values()) group.destroy()
    this.groups.clear()
    this.aliases.clear()
    this.stateListeners.clear()
  }

  async listTargets(sessionId: string): Promise<TabTargetDriver[]> {
    return await this.ensureGroup(this.aliases.resolve(sessionId, 'default')).ensureSlotsForCdp()
  }

  async getTarget(sessionId: string, targetId: string): Promise<TabTargetDriver | null> {
    const group = this.ensureGroup(this.aliases.resolve(sessionId, 'default'))
    await group.ensureSlotsForCdp()
    return group.getSlot(targetId)
  }

  async createTarget(sessionId: string, url: string): Promise<TabTargetDriver> {
    const key = this.aliases.resolve(sessionId, 'default')
    const slot = await this.ensureGroup(key).createTab(url, true, true)
    this.syncAndBroadcast(key)
    return slot
  }

  async closeTarget(sessionId: string, targetId: string): Promise<boolean> {
    const key = this.aliases.resolve(sessionId, 'default')
    const closed = this.groups.get(key)?.closeTab(targetId) ?? false
    this.syncAndBroadcast(key)
    return closed
  }

  async activateTarget(sessionId: string, targetId: string): Promise<boolean> {
    const key = this.aliases.resolve(sessionId, 'default')
    const selected = this.groups.get(key)?.selectTab(targetId) ?? false
    this.syncAndBroadcast(key)
    return selected
  }

  subscribeSessionTargets(sessionId: string, handlers: SessionTargetEvents): () => void {
    return this.ensureGroup(this.aliases.resolve(sessionId, 'default')).subscribeTargets(handlers)
  }

  private ensureGroup(sessionId: string): SessionTabGroup {
    let group = this.groups.get(sessionId)
    if (!group) {
      group = new SessionTabGroup(sessionId, EMBEDDED_BROWSER_PARTITION, () => this.syncAndBroadcast(sessionId))
      this.groups.set(sessionId, group)
    }
    return group
  }

  private syncAndBroadcast(sessionId: string): void {
    this.syncMountedView()
    this.emitState(this.getState(sessionId))
  }

  private syncMountedView(): void {
    if (this.window.isDestroyed()) return
    const focused = this.groups.get(this.focusedSessionId)
    const desired = focused && focused.isOpen() && focused.hasValidBounds()
      ? focused.activeSlot()?.view ?? null
      : null
    if (desired === this.mountedView) {
      if (desired && focused) desired.setBounds(focused.bounds())
      return
    }
    this.unmountCurrentView()
    if (desired && focused) {
      desired.setBounds(focused.bounds())
      this.window.contentView.addChildView(desired)
      this.mountedView = desired
    }
  }

  private unmountCurrentView(): void {
    if (!this.mountedView) return
    if (!this.window.isDestroyed()) {
      try { this.window.contentView.removeChildView(this.mountedView) } catch {}
    }
    this.mountedView = null
  }

  private resolveDownloadDir(contents?: WebContents): string | null {
    if (contents && !contents.isDestroyed()) {
      for (const [sessionId, group] of this.groups.entries()) {
        if (group.ownsWebContents(contents)) {
          return this.downloadResolver?.(sessionId) ?? null
        }
      }
    }
    return this.downloadResolver?.(this.focusedSessionId) ?? null
  }

  private emitState(state: EmbeddedBrowserSessionState): void {
    for (const listener of this.stateListeners) listener(state)
  }
}
