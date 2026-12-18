import type {
  EmbeddedBrowserBounds,
  EmbeddedBrowserSessionState,
  EmbeddedBrowserTabSummary,
} from '../main/embedded_browser/types'

export type {
  EmbeddedBrowserBounds,
  EmbeddedBrowserSessionState,
  EmbeddedBrowserTabSummary,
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
