import { randomUUID } from 'node:crypto'
import type { HandlerDetails, WebContents } from 'electron'
import { EmbeddedTabSlot, type AdoptablePopupOptions } from './tab_slot'
import { SessionTargetBroadcaster } from './target_broadcaster'
import type {
  EmbeddedBrowserBounds,
  EmbeddedBrowserSessionState,
  SessionTargetEvents,
} from './types'
import { isAllowedEmbeddedUrl, normalizeEmbeddedNavigationUrl } from './url_policy'

const MAX_SESSION_TABS = 12
const ZERO_BOUNDS: EmbeddedBrowserBounds = { x: 0, y: 0, width: 0, height: 0 }

export class SessionTabGroup {
  private readonly tabs = new Map<string, EmbeddedTabSlot>()
  private readonly targets = new SessionTargetBroadcaster()
  private readonly openerIds = new Map<string, string>()
  private activeTabIdValue: string | null = null
  private initialBlankId: string | null = null
  private panelOpen = false
  private revealRequestId = ''
  private boundsValue: EmbeddedBrowserBounds = { ...ZERO_BOUNDS }

  constructor(
    readonly sessionId: string,
    private readonly partition: string,
    private readonly onGroupChanged: () => void,
  ) {}

  requestReveal(): void { this.revealRequestId = randomUUID() }

  isOpen(): boolean {
    return this.panelOpen
  }

  bounds(): EmbeddedBrowserBounds {
    return { ...this.boundsValue }
  }

  hasValidBounds(): boolean {
    return this.boundsValue.width > 0 && this.boundsValue.height > 0
  }

  ownsWebContents(contents: WebContents): boolean {
    return this.allSlots().some((slot) => slot.view.webContents === contents)
  }

  activeSlot(): EmbeddedTabSlot | null {
    if (!this.activeTabIdValue) return null
    return this.tabs.get(this.activeTabIdValue) ?? null
  }

  allSlots(): EmbeddedTabSlot[] {
    return [...this.tabs.values()].filter((slot) => !slot.isDestroyed())
  }

  getSlot(tabId: string): EmbeddedTabSlot | null {
    const slot = this.tabs.get(tabId)
    return slot && !slot.isDestroyed() ? slot : null
  }

  state(isFocusedSession: boolean): EmbeddedBrowserSessionState {
    const active = this.activeSlot()
    const visible = isFocusedSession && this.panelOpen && Boolean(active) && this.hasValidBounds()
    return {
      sessionId: this.sessionId,
      revealRequestId: this.revealRequestId,
      open: this.panelOpen,
      visible,
      activeTabId: active?.targetId ?? null,
      url: active?.url() ?? 'about:blank',
      title: active?.title() ?? '',
      loading: active?.isLoading() ?? false,
      canGoBack: active?.canGoBack() ?? false,
      canGoForward: active?.canGoForward() ?? false,
      crashed: active?.isCrashed() ?? false,
      unresponsive: active?.isUnresponsive() ?? false,
      tabs: this.allSlots().map((slot) => slot.summary(slot.targetId === active?.targetId)),
    }
  }

  setOpen(open: boolean): void {
    if (open && this.tabs.size === 0) {
      this.initialBlankId = this.spawnSlot().targetId
    }
    this.panelOpen = open
    this.onGroupChanged()
  }

  setBounds(bounds: EmbeddedBrowserBounds): void {
    this.boundsValue = {
      x: Math.max(0, Math.round(bounds.x)),
      y: Math.max(0, Math.round(bounds.y)),
      width: Math.max(0, Math.round(bounds.width)),
      height: Math.max(0, Math.round(bounds.height)),
    }
    this.activeSlot()?.setBounds(this.boundsValue)
    this.onGroupChanged()
  }

  async ensureSlotsForCdp(): Promise<EmbeddedTabSlot[]> {
    if (this.allSlots().length === 0) {
      const slot = this.spawnSlot()
      this.initialBlankId = slot.targetId
      await slot.ensureReady()
    }
    return this.allSlots()
  }

  async createTab(rawUrl = 'about:blank', activate = true, reuseInitialBlank = false): Promise<EmbeddedTabSlot> {
    const initial = reuseInitialBlank && this.initialBlankId ? this.getSlot(this.initialBlankId) : null
    const reusable = initial?.url() === 'about:blank' ? initial : null
    if (!reusable && this.allSlots().length >= MAX_SESSION_TABS) {
      throw new Error(`Maximum embedded browser tabs (${MAX_SESSION_TABS}) reached`)
    }
    const normalized = normalizeEmbeddedNavigationUrl(rawUrl)
    if (!isAllowedEmbeddedUrl(normalized)) {
      throw new Error(`Unsupported embedded browser URL: ${rawUrl}`)
    }
    const slot = reusable ?? this.spawnSlot()
    if (reusable) this.initialBlankId = null
    if (activate) {
      this.activeTabIdValue = slot.targetId
    }
    await slot.ensureReady()
    if (normalized !== 'about:blank') {
      await slot.navigate(normalized)
    }
    this.onGroupChanged()
    return slot
  }

  selectTab(tabId: string): boolean {
    const slot = this.getSlot(tabId)
    if (!slot) return false
    this.activeTabIdValue = slot.targetId
    slot.setBounds(this.boundsValue)
    this.onGroupChanged()
    return true
  }

  closeTab(tabId: string): boolean {
    const slot = this.tabs.get(tabId)
    if (!slot) return false
    const orderedIds = this.allSlots().map((item) => item.targetId)
    const closedIndex = orderedIds.indexOf(tabId)
    const openerId = this.openerIds.get(tabId)
    this.openerIds.delete(tabId)
    for (const [child, opener] of this.openerIds) {
      if (opener === tabId) this.openerIds.delete(child)
    }
    if (this.initialBlankId === tabId) this.initialBlankId = null
    this.tabs.delete(tabId)
    slot.destroy()
    this.targets.emitDestroyed(tabId)

    const remaining = this.allSlots()
    if (remaining.length === 0) {
      this.activeTabIdValue = null
      this.panelOpen = false
    } else if (this.activeTabIdValue === tabId) {
      const nextIndex = Math.min(Math.max(0, closedIndex - 1), remaining.length - 1)
      this.activeTabIdValue = openerId && this.getSlot(openerId)
        ? openerId
        : remaining[nextIndex]?.targetId ?? remaining[0]!.targetId
      this.activeSlot()?.setBounds(this.boundsValue)
    }
    this.onGroupChanged()
    return true
  }

  subscribeTargets(handlers: SessionTargetEvents): () => void {
    return this.targets.subscribe(handlers)
  }

  destroy(): void {
    for (const [tabId, slot] of this.tabs.entries()) {
      slot.destroy()
      this.targets.emitDestroyed(tabId)
    }
    this.tabs.clear()
    this.openerIds.clear()
    this.targets.clear()
    this.activeTabIdValue = null
    this.panelOpen = false
  }

  private spawnSlot(popupOptions?: AdoptablePopupOptions, openerId?: string): EmbeddedTabSlot {
    const tabId = `tab-${randomUUID().slice(0, 8)}`
    const slot = new EmbeddedTabSlot(
      tabId,
      this.partition,
      {
        onStateChanged: () => {
          this.targets.emitChanged(slot)
          this.onGroupChanged()
        },
        onActivateFromAgent: (activatedId) => {
          this.activeTabIdValue = activatedId
          this.activeSlot()?.setBounds(this.boundsValue)
          this.onGroupChanged()
        },
        onAdoptPopup: (details, options) => this.adoptPopup(details, options, tabId),
      },
      popupOptions,
    )
    slot.openerTargetId = openerId
    if (openerId) this.openerIds.set(tabId, openerId)
    this.tabs.set(tabId, slot)
    if (!this.activeTabIdValue) this.activeTabIdValue = tabId
    slot.setBounds(this.boundsValue)
    this.targets.emitCreated(slot)
    return slot
  }

  private adoptPopup(details: HandlerDetails, options: AdoptablePopupOptions, openerId: string): WebContents {
    if (this.allSlots().length >= MAX_SESSION_TABS) {
      const current = this.activeSlot() ?? this.spawnSlot()
      void current.navigate(details.url).catch(() => undefined)
      return current.view.webContents
    }
    const popupSlot = this.spawnSlot(options, openerId)
    this.activeTabIdValue = popupSlot.targetId
    this.onGroupChanged()
    return popupSlot.view.webContents
  }
}
