export type BrowserPurpose = 'automation' | 'internal' | 'preview'
export type CodePermissionMode = 'ask' | 'auto' | 'full' | 'custom'

export interface BrowserBounds {
  x: number
  y: number
  width: number
  height: number
}

export interface Settings {
  service_url: string
  service_main_id?: string
  server_configured: boolean
  backend_url: string
  agent_ws_url: string
  user_id: string
  auth_token: string
  auto_start_agent: boolean
  language: 'zh' | 'en'
  timezone: string
}

export interface EnterpriseConnectionResult {
  settings: Settings
  org_name: string
  main_id: string
  services_ready: boolean
}

export interface DesktopCompatibilityAssessment {
  level: 'aligned' | 'server-older' | 'client-older' | 'unverified' | 'legacy' | 'unavailable' | 'unconfigured'
  desktop_version: string
  server_version?: string
  checked_at: number
}

export interface DesktopCompatibilityState {
  current: DesktopCompatibilityAssessment
  candidate?: DesktopCompatibilityAssessment
}

export interface SaveResult {
  saved: boolean
  path?: string
}

export type DesktopUpdatePhase =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'installing'
  | 'error'
  | 'disabled'

export interface DesktopUpdateState {
  phase: DesktopUpdatePhase
  current_version: string
  available_version?: string
  progress_percent?: number
  transferred_bytes?: number
  total_bytes?: number
  bytes_per_second?: number
  message?: string
}

export type DshRuntimePhase = 'stopped' | 'starting' | 'ready' | 'restarting' | 'stopping' | 'failed'

export interface DshRuntimeStatus {
  phase: DshRuntimePhase
  generation: number
  restart_count: number
  kernel_version: string
  protocol_version: string
  port?: number
  pid?: number
  last_error?: string
}

export interface DshWorkspace {
  workspace_id: string
  title: string
  path: string
  status: 'ok' | 'missing-dir'
  session_ids: string[]
  created_at: string
  updated_at: string
  git_branch?: string
}

export interface DshGitBranchRef {
  name: string
  full_ref: string
  kind: 'local' | 'remote'
  commit: string
  current: boolean
}

export interface DshGitBranchSnapshot {
  current_branch: string
  head_commit: string
  detached: boolean
  dirty: boolean
  branches: DshGitBranchRef[]
}

export interface DshCodeSession {
  runtime_id: string
  kernel_session_id: string
  dsh_workspace_id: string
  preset_id: 'code'
  profile_version: string
  model_instance_id: string
  conversation_id: string
  binding_id: string
  source_workspace_id: string
  git_branch?: string
  source_ref?: string
  base_commit?: string
  detached_head?: boolean
  execution_mode?: 'local' | 'worktree'
  worktree: boolean
}

export interface DshTurnCancelResult {
  accepted: boolean
  jobs_pending: boolean
  turn_pending: boolean
  runtime_recovered: boolean
}

export interface DshNativeEvent {
  cursor: number
  nativeType: string
  nativeSeq?: number
  time: number
  data: Record<string, unknown>
}

export interface DshExecutionEvent {
  v: 3
  event_id: string
  id: string
  ts: number
  type: 'run.started' | 'run.completed' | 'run.failed' | 'run.cancelled'
    | 'item.started' | 'item.updated' | 'item.delta' | 'item.completed' | 'item.failed'
  item_kind?: 'steering' | 'commentary' | 'final_answer' | 'tool' | 'approval' | 'activity' | 'error'
  item_id?: string
  revision: number
  stream_seq: number
  stream_seq_end: number
  payload: Record<string, unknown>
}

export interface DshPendingApproval {
  approval_id: string
  session_id: string
  tool_name: string
  call_id: string
  reason: string
  created_at: number
}

export interface DshWorkspaceInspection {
  generated_at: number
  branch: string
  files: Array<{ path: string; kind: 'file' | 'directory'; depth: number }>
  changes: Array<{ path: string; status: string; additions: number | null; deletions: number | null; binary: boolean }>
  diff: string
  diff_truncated: boolean
  git_available: boolean
}

export interface DshWorkspaceSummary {
  generated_at: number
  branch: string
  changes: Array<{ path: string; status: string; additions: number | null; deletions: number | null; binary: boolean }>
  git_available: boolean
  head_commit: string
  upstream: string
  ahead: number | null
  behind: number | null
  remote_names: string[]
}

export interface DshGitPushResult {
  commit_hash: string
  branch: string
  remote: string
  upstream: string
}

export interface DshGitCommitResult {
  commit_hash: string
  short_hash: string
  branch: string
  message: string
  changed_files: number
  push?: DshGitPushResult
  push_error?: string
}

export interface DshTaskFileChange {
  path: string
  status: string
  additions: number | null
  deletions: number | null
  binary: boolean
}

export interface DshTaskChangeSet {
  task_id: string
  session_id: string
  created_at: number
  files: DshTaskFileChange[]
  additions: number
  deletions: number
  undo_available: boolean
  undone: boolean
}

export interface DshTaskFileDiff { path: string; diff: string; binary: boolean }

export interface DshDirectoryEntry { name: string; path: string; kind: 'file' | 'directory'; size: number | null }
export interface DshFilePreview {
  path: string; name: string; kind: 'text' | 'image' | 'binary'; language: string
  content: string; mime_type: string; size: number; truncated: boolean
}
export interface DshFileDiff { path: string; diff: string; truncated: boolean; binary: boolean }
export interface DshTerminalEvent {
  terminal_id: string; session_id: string; type: 'data' | 'exit'; data?: string; exit_code?: number
}

export * from './native_session_contracts'
