export interface NativeBrowserBounds {
  x: number
  y: number
  width: number
  height: number
}

export interface NativeBrowserTabSummary {
  id: string
  url: string
  title: string
  loading: boolean
  active: boolean
}

export interface NativeBrowserSessionState {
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
  tabs: NativeBrowserTabSummary[]
}

export interface DshNativeSession {
  runtime_id: string
  kernel_session_id: string
  preset_id: 'askai-desktop-native'
  profile_version: string
  model_instance_id: string
  conversation_id: string
  binding_id: string
  sandbox_dir: string
}

export type CuaPermissionKind = 'accessibility' | 'screenRecording'

export interface CuaApplicationDecision {
  id: string
  name: string
  bundleId?: string
  executablePath?: string
  updatedAt?: string
}

export interface CuaStatusSnapshot {
  supported: boolean
  platform: string
  provider: string | null
  ptcPersistent: boolean
  systemStatus: Record<string, unknown> | null
  applications: {
    allowedApps: CuaApplicationDecision[]
    blockedApps: CuaApplicationDecision[]
    durable: boolean
  }
  applicationIcons: Record<string, unknown>
}
