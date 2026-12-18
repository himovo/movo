import type {
  DebuggerMessageHandler,
  EmbeddedBrowserCdpProvider,
  SessionTargetEvents,
  TabDebuggerPort,
  TabTargetDriver,
} from './types'

export class FakeTabTarget implements TabTargetDriver {
  private currentUrl: string
  private currentTitle: string
  private attached = false
  private destroyed = false
  private activatedCount = 0
  readonly commands: Array<{ method: string; params?: Record<string, unknown>; sessionId?: string }> = []
  private readonly messageListeners = new Set<DebuggerMessageHandler>()
  private readonly detachListeners = new Set<() => void>()
  private readonly destroyedListeners = new Set<() => void>()
  private readonly crashedListeners = new Set<(reason: string) => void>()

  constructor(
    readonly targetId: string,
    initialUrl = 'about:blank',
    initialTitle = 'Blank',
  ) {
    this.currentUrl = initialUrl
    this.currentTitle = initialTitle
  }

  url(): string { return this.currentUrl }
  title(): string { return this.currentTitle }
  isDestroyed(): boolean { return this.destroyed }
  isDebuggerAttached(): boolean { return this.attached }
  activations(): number { return this.activatedCount }
  async ensureReady(): Promise<void> {}
  async navigate(url: string): Promise<void> { this.currentUrl = url }
  activateFromAgent(): void { this.activatedCount += 1 }

  crashRenderer(reason = 'crashed'): void {
    for (const listener of [...this.crashedListeners]) listener(reason)
  }

  destroy(): void {
    this.destroyed = true
    this.attached = false
    for (const listener of [...this.destroyedListeners]) listener()
  }

  debuggerPort(): TabDebuggerPort {
    return {
      isAttached: () => this.attached,
      attach: () => { this.attached = true },
      detach: () => {
        this.attached = false
        for (const listener of this.detachListeners) listener()
      },
      sendCommand: async (method, params, sessionId) => {
        this.commands.push({ method, params, sessionId })
        if (method === 'Page.navigate' && typeof params?.url === 'string') {
          this.currentUrl = params.url
          return { frameId: 'main-frame', loaderId: 'loader-1' }
        }
        if (method === 'WebMCP.enable') {
          throw new Error("'WebMCP.enable' wasn't found")
        }
        return { ok: true }
      },
      onMessage: (listener) => {
        this.messageListeners.add(listener)
        return () => this.messageListeners.delete(listener)
      },
      onDetach: (listener) => {
        this.detachListeners.add(listener)
        return () => this.detachListeners.delete(listener)
      },
    }
  }

  onRendererCrashed(listener: (reason: string) => void): () => void {
    this.crashedListeners.add(listener)
    return () => this.crashedListeners.delete(listener)
  }

  onDestroyed(listener: () => void): () => void {
    this.destroyedListeners.add(listener)
    return () => this.destroyedListeners.delete(listener)
  }
}

export class FakeSessionProvider implements EmbeddedBrowserCdpProvider {
  readonly sessions = new Map<string, FakeTabTarget[]>()
  private readonly subscribers = new Map<string, Set<SessionTargetEvents>>()
  private counter = 0

  private ensureList(sessionId: string): FakeTabTarget[] {
    let list = this.sessions.get(sessionId)
    if (!list) {
      list = [new FakeTabTarget(`${sessionId}-tab-${++this.counter}`, `https://${sessionId}.example.com`, sessionId)]
      this.sessions.set(sessionId, list)
    }
    return list
  }

  async listTargets(sessionId: string): Promise<TabTargetDriver[]> {
    return [...this.ensureList(sessionId)]
  }

  async getTarget(sessionId: string, targetId: string): Promise<TabTargetDriver | null> {
    return this.ensureList(sessionId).find((item) => item.targetId === targetId) ?? null
  }

  async createTarget(sessionId: string, url: string): Promise<TabTargetDriver> {
    const list = this.ensureList(sessionId)
    const target = new FakeTabTarget(`${sessionId}-tab-${++this.counter}`, url, 'Created')
    list.push(target)
    for (const sub of this.subscribers.get(sessionId) ?? []) {
      sub.onTargetCreated?.({
        targetId: target.targetId,
        type: 'page',
        title: target.title(),
        url: target.url(),
        attached: false,
        canAccessOpener: false,
      })
    }
    return target
  }

  async closeTarget(sessionId: string, targetId: string): Promise<boolean> {
    const list = this.ensureList(sessionId)
    const idx = list.findIndex((item) => item.targetId === targetId)
    if (idx < 0) return false
    const [removed] = list.splice(idx, 1)
    removed?.destroy()
    for (const sub of this.subscribers.get(sessionId) ?? []) {
      sub.onTargetDestroyed?.(targetId)
    }
    return true
  }

  async activateTarget(sessionId: string, targetId: string): Promise<boolean> {
    const target = await this.getTarget(sessionId, targetId)
    target?.activateFromAgent()
    return Boolean(target)
  }

  subscribeSessionTargets(sessionId: string, handlers: SessionTargetEvents): () => void {
    let set = this.subscribers.get(sessionId)
    if (!set) {
      set = new Set()
      this.subscribers.set(sessionId, set)
    }
    set.add(handlers)
    return () => set!.delete(handlers)
  }
}
