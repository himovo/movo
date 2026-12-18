export interface EmbeddedBrowserBounds {
  x: number
  y: number
  width: number
  height: number
}

export interface EmbeddedBrowserTabSummary {
  id: string
  url: string
  title: string
  loading: boolean
  active: boolean
  crashed?: boolean
  unresponsive?: boolean
}

export interface EmbeddedBrowserSessionState {
  sessionAliases?: string[]
  sessionId: string
  revealRequestId?: string
  open: boolean
  visible: boolean
  activeTabId: string | null
  url: string
  title: string
  loading: boolean
  canGoBack: boolean
  canGoForward: boolean
  crashed?: boolean
  unresponsive?: boolean
  tabs: EmbeddedBrowserTabSummary[]
}

export function emptyEmbeddedBrowserState(sessionId: string): EmbeddedBrowserSessionState {
  return {
    sessionId,
    revealRequestId: '',
    open: false,
    visible: false,
    activeTabId: null,
    url: 'about:blank',
    title: '',
    loading: false,
    canGoBack: false,
    canGoForward: false,
    crashed: false,
    unresponsive: false,
    tabs: [],
  }
}

export interface EmbeddedBrowserCdpEndpoint {
  baseUrl: string
  token: string
  port: number
}

export interface CdpTargetInfo {
  targetId: string
  type: 'page'
  title: string
  url: string
  attached: boolean
  openerId?: string
  canAccessOpener: boolean
}

export interface DebuggerMessageHandler {
  (method: string, params: Record<string, unknown>, childSessionId: string): void
}

export interface TabDebuggerPort {
  isAttached(): boolean
  attach(protocolVersion?: string): void
  detach(): void
  sendCommand(
    method: string,
    commandParams?: Record<string, unknown>,
    sessionId?: string,
  ): Promise<unknown>
  onMessage(listener: DebuggerMessageHandler): () => void
  onDetach(listener: () => void): () => void
}

export interface TabTargetDriver {
  readonly openerTargetId?: string
  readonly targetId: string
  url(): string
  title(): string
  isDestroyed(): boolean
  ensureReady(): Promise<void>
  navigate(url: string): Promise<void>
  activateFromAgent(): void
  showAgentPointer?(params: Record<string, unknown>): void
  respondToNativeDialog?(accepted: boolean, promptText?: string): boolean
  cancelPendingDialogs?(): void
  onDialogEvent?(listener: (method: string, params: Record<string, unknown>) => void): () => void
  onRendererCrashed?(listener: (reason: string) => void): () => void
  debuggerPort(): TabDebuggerPort
  onDestroyed(listener: () => void): () => void
}

export interface SessionTargetEvents {
  onTargetCreated?: (targetInfo: CdpTargetInfo) => void
  onTargetInfoChanged?: (targetInfo: CdpTargetInfo) => void
  onTargetDestroyed?: (targetId: string) => void
}

export interface EmbeddedBrowserCdpProvider {
  listTargets(sessionId: string): Promise<TabTargetDriver[]>
  getTarget(sessionId: string, targetId: string): Promise<TabTargetDriver | null>
  createTarget(sessionId: string, url: string): Promise<TabTargetDriver>
  closeTarget(sessionId: string, targetId: string): Promise<boolean>
  activateTarget(sessionId: string, targetId: string): Promise<boolean>
  subscribeSessionTargets(sessionId: string, handlers: SessionTargetEvents): () => void
}
