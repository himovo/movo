import { steeringBridge } from './steering'
import { contextBridge, ipcRenderer } from 'electron'
import type { BrowserPurpose, DesktopUpdateState, DshCodeSession, DshDirectoryEntry, DshExecutionEvent, DshFileDiff, DshFilePreview, DshGitBranchSnapshot, DshGitCommitResult, DshGitPushResult, DshPendingApproval, DshRuntimeStatus, DshTaskChangeSet, DshTaskFileDiff, DshTerminalEvent, DshTurnCancelResult, DshWorkspace, DshWorkspaceInspection, DshWorkspaceSummary, EnterpriseConnectionResult, SaveResult, Settings } from '../shared/contracts'
import { createNativeAutomationPreloadBridge } from './native_automation_bridge'

contextBridge.exposeInMainWorld('__ASKAI_ELECTRON__', {
  ...createNativeAutomationPreloadBridge(),
  windowTitlebar: {
    openMenu: (name: 'file' | 'edit' | 'view', point: { x: number; y: number }): Promise<void> =>
      ipcRenderer.invoke('desktop:window-menu-open', name, point),
    setDark: (dark: boolean): Promise<void> => ipcRenderer.invoke('desktop:window-titlebar-theme', dark),
    onAction: (listener: (action: 'new-chat' | 'add-project' | 'toggle-sidebar') => void) => {
      const handler = (_event: unknown, action: 'new-chat' | 'add-project' | 'toggle-sidebar') => listener(action)
      ipcRenderer.on('desktop:window-menu-action', handler)
      return () => ipcRenderer.removeListener('desktop:window-menu-action', handler)
    },
  },
  settings: {
    get: (): Promise<Settings> => ipcRenderer.invoke('desktop:settings-get'),
    update: (next: Settings): Promise<Settings> => ipcRenderer.invoke('desktop:settings-update', next),
  },
  authorizeSso: (url: string, state: string): Promise<string | null> => ipcRenderer.invoke('desktop:sso', url, state),
  enterprise: {
    connect: (address: string): Promise<EnterpriseConnectionResult> => ipcRenderer.invoke('desktop:enterprise-connect', address),
  },
  pluginUi: {
    relay: (url: string): Promise<string> => ipcRenderer.invoke('desktop:plugin-ui-relay', url),
  },
  compatibility: {
    state: () => ipcRenderer.invoke('desktop:compatibility-state'),
    check: () => ipcRenderer.invoke('desktop:compatibility-check'),
    onState: (listener: (state: import('../shared/contracts').DesktopCompatibilityState) => void) => {
      const handler = (_event: unknown, state: import('../shared/contracts').DesktopCompatibilityState) => listener(state)
      ipcRenderer.on('desktop:compatibility-state', handler)
      return () => ipcRenderer.removeListener('desktop:compatibility-state', handler)
    },
  },
  updates: {
    state: (): Promise<DesktopUpdateState> => ipcRenderer.invoke('desktop:update-state'),
    check: (): Promise<DesktopUpdateState> => ipcRenderer.invoke('desktop:update-check'),
    download: (): Promise<DesktopUpdateState> => ipcRenderer.invoke('desktop:update-download'),
    install: (): Promise<{ installing: boolean }> => ipcRenderer.invoke('desktop:update-install'),
    onState: (listener: (state: DesktopUpdateState) => void) => {
      const handler = (_event: unknown, state: DesktopUpdateState) => listener(state)
      ipcRenderer.on('desktop:update-state', handler)
      return () => ipcRenderer.removeListener('desktop:update-state', handler)
    },
  },
  dshRuntime: {
    status: (): Promise<DshRuntimeStatus> => ipcRenderer.invoke('desktop:dsh-runtime-status'),
    start: (): Promise<DshRuntimeStatus> => ipcRenderer.invoke('desktop:dsh-runtime-start'),
    stop: (): Promise<DshRuntimeStatus> => ipcRenderer.invoke('desktop:dsh-runtime-stop'),
    restart: (): Promise<DshRuntimeStatus> => ipcRenderer.invoke('desktop:dsh-runtime-restart'),
    diagnostics: (): Promise<readonly string[]> => ipcRenderer.invoke('desktop:dsh-runtime-diagnostics'),
    onStatus: (listener: (status: DshRuntimeStatus) => void) => {
      const handler = (_event: unknown, status: DshRuntimeStatus) => listener(status)
      ipcRenderer.on('desktop:dsh-runtime-status', handler)
      return () => ipcRenderer.removeListener('desktop:dsh-runtime-status', handler)
    },
  },
  dshWorkspace: {
    prewarm: (id: string, model: string): Promise<void> => ipcRenderer.invoke('desktop:dsh-workspace-prewarm', id, model),
    snapshot: (identity: string, token: string) => ipcRenderer.invoke('desktop:project-snapshot', identity, token),
    relocate: (replace: string) => ipcRenderer.invoke('desktop:dsh-workspace-select', { replace }),
    list: (model_id?: string): Promise<DshWorkspace[]> => ipcRenderer.invoke('desktop:dsh-workspaces-list', { model_id }),
    select: (model_id?: string): Promise<DshWorkspace | null> => ipcRenderer.invoke('desktop:dsh-workspace-select', { model_id }),
    rename: (workspace_id: string, title: string, model_id?: string): Promise<DshWorkspace> =>
      ipcRenderer.invoke('desktop:dsh-workspace-rename', { workspace_id, title, model_id }),
    delete: (workspace_id: string, model_id?: string): Promise<boolean> =>
      ipcRenderer.invoke('desktop:dsh-workspace-delete', { workspace_id, model_id }),
    branches: (workspace_id: string, model_id?: string): Promise<DshGitBranchSnapshot> =>
      ipcRenderer.invoke('desktop:dsh-workspace-branches', { workspace_id, model_id }),
    switchBranch: (workspace_id: string, full_ref: string, model_id?: string): Promise<DshGitBranchSnapshot> =>
      ipcRenderer.invoke('desktop:dsh-workspace-branch-switch', { workspace_id, full_ref, model_id }),
    createBranch: (workspace_id: string, name: string, source_ref = 'HEAD', model_id?: string): Promise<DshGitBranchSnapshot> =>
      ipcRenderer.invoke('desktop:dsh-workspace-branch-create', { workspace_id, name, source_ref, model_id }),
    createCodeSession: (workspace_id: string, draft_id: string, title: string, model_id?: string, use_worktree?: boolean, source_ref?: string, permission_mode = 'ask'): Promise<DshCodeSession> =>
      ipcRenderer.invoke('desktop:dsh-code-session-create', { workspace_id, draft_id, title, model_id, use_worktree, source_ref, permission_mode }),
  },
  dshCodeSession: {
    ...steeringBridge('code'),
    codeHistory: (id: string, tasks: string[]) => ipcRenderer.invoke('desktop:code-history', id, tasks),
    historyPreset: (id: string) => ipcRenderer.invoke('desktop:history-preset', id),
    openPresentedFile: (session_id: string, artifact_id: string, filename?: string): Promise<{ opened: boolean }> =>
      ipcRenderer.invoke('desktop:dsh-presented-file-open', { session_id, artifact_id, filename }),
    savePresentedFile: (session_id: string, artifact_id: string, filename?: string): Promise<{ saved: boolean }> =>
      ipcRenderer.invoke('desktop:dsh-presented-file-save', { session_id, artifact_id, filename }),
    readPresentedText: (session_id: string, artifact_id: string, filename?: string): Promise<{ text: string; filename: string }> =>
      ipcRenderer.invoke('desktop:dsh-presented-file-text', { session_id, artifact_id, filename }),
    send: (session_id: string, text: string, permission_mode = 'ask', selected_skill_id?: string, attachments?: Array<{ name: string; mediaType: string; data: Uint8Array }>, reasoning_level?: string): Promise<{ accepted: boolean; messageId: string }> =>
      ipcRenderer.invoke('desktop:dsh-code-session-send', { session_id, text, permission_mode, selected_skill_id, attachments, reasoning_level }),
    openPermissionConfig: (): Promise<string> => ipcRenderer.invoke('desktop:dsh-code-permission-config-open'),
    validatePermissionConfig: (): Promise<string> => ipcRenderer.invoke('desktop:dsh-code-permission-config-validate'),
    attach: (conversation_id: string, model?: string, prepare?: boolean): Promise<DshCodeSession | null> =>
      ipcRenderer.invoke('desktop:dsh-code-session-attach', { conversation_id, model, prepare }),
    recover: (conversationId: string, messageId: string, stop: boolean): Promise<boolean | null> =>
      ipcRenderer.invoke('desktop:dsh-code-session-recover', { conversationId, messageId, stop }),
    cancel: (session_id: string, expected?: string): Promise<DshTurnCancelResult> =>
      ipcRenderer.invoke('desktop:dsh-code-session-cancel', { session_id, expected }),
    subscribe: (session_id: string, after = -1): Promise<{ subscribed: boolean }> =>
      ipcRenderer.invoke('desktop:dsh-code-session-events-subscribe', { session_id, after }),
    unsubscribe: (session_id: string): Promise<{ unsubscribed: boolean }> =>
      ipcRenderer.invoke('desktop:dsh-code-session-events-unsubscribe', { session_id }),
    onEvent: (listener: (session_id: string, event: DshExecutionEvent) => void) => {
      const handler = (_event: unknown, session_id: string, event: DshExecutionEvent) => listener(session_id, event)
      ipcRenderer.on('desktop:dsh-code-session-event', handler)
      return () => ipcRenderer.removeListener('desktop:dsh-code-session-event', handler)
    },
    approvals: (session_id: string): Promise<DshPendingApproval[]> =>
      ipcRenderer.invoke('desktop:dsh-code-session-approvals', { session_id }),
    questions: (session_id: string) =>
      ipcRenderer.invoke('desktop:dsh-code-session-questions', { session_id }),
    answerQuestion: (session_id: string, question_id: string, answers: Array<{ id: string; selected: string[]; custom?: string }>) =>
      ipcRenderer.invoke('desktop:dsh-code-session-question-answer', { session_id, question_id, answers }),
    inspect: (session_id: string): Promise<DshWorkspaceInspection> =>
      ipcRenderer.invoke('desktop:dsh-code-session-inspect', { session_id }),
    summary: (session_id: string): Promise<DshWorkspaceSummary> =>
      ipcRenderer.invoke('desktop:dsh-code-workspace-summary', { session_id }),
    listDirectory: (session_id: string, path = ''): Promise<DshDirectoryEntry[]> =>
      ipcRenderer.invoke('desktop:dsh-code-directory-list', { session_id, path }),
    previewFile: (session_id: string, path: string): Promise<DshFilePreview> =>
      ipcRenderer.invoke('desktop:dsh-code-file-preview', { session_id, path }),
    fileDiff: (session_id: string, path: string): Promise<DshFileDiff> =>
      ipcRenderer.invoke('desktop:dsh-code-file-diff', { session_id, path }),
    commit: (session_id: string, message: string, push = false, branch_name?: string, paths?: string[]): Promise<DshGitCommitResult> =>
      ipcRenderer.invoke('desktop:dsh-code-workspace-commit', { session_id, message, push, branch_name, paths }),
    push: (session_id: string, expected_commit_hash?: string): Promise<DshGitPushResult> =>
      ipcRenderer.invoke('desktop:dsh-code-workspace-push', { session_id, expected_commit_hash }),
    latestTaskChanges: (session_id: string): Promise<DshTaskChangeSet | null> =>
      ipcRenderer.invoke('desktop:dsh-code-task-changes-latest', { session_id }),
    undoTaskChanges: (session_id: string, task_id: string): Promise<DshTaskChangeSet> =>
      ipcRenderer.invoke('desktop:dsh-code-task-changes-undo', { session_id, task_id }),
    taskFileDiff: (session_id: string, task_id: string, path: string): Promise<DshTaskFileDiff> =>
      ipcRenderer.invoke('desktop:dsh-code-task-file-diff', { session_id, task_id, path }),
    createTerminal: (session_id: string, cols?: number, rows?: number): Promise<{ terminal_id: string }> =>
      ipcRenderer.invoke('desktop:dsh-project-terminal-create', { session_id, cols, rows }),
    writeTerminal: (terminal_id: string, data: string) =>
      ipcRenderer.invoke('desktop:dsh-project-terminal-write', { terminal_id, data }),
    resizeTerminal: (terminal_id: string, cols: number, rows: number) =>
      ipcRenderer.invoke('desktop:dsh-project-terminal-resize', { terminal_id, cols, rows }),
    closeTerminal: (terminal_id: string) =>
      ipcRenderer.invoke('desktop:dsh-project-terminal-close', { terminal_id }),
    onTerminalEvent: (listener: (event: DshTerminalEvent) => void) => {
      const handler = (_event: unknown, value: DshTerminalEvent) => listener(value)
      ipcRenderer.on('desktop:dsh-project-terminal-event', handler)
      return () => ipcRenderer.removeListener('desktop:dsh-project-terminal-event', handler)
    },
    decideApproval: (session_id: string, approval_id: string, decision: 'approved' | 'rejected', grant_scope: 'once' | 'session') =>
      ipcRenderer.invoke('desktop:dsh-code-session-approval-decide', { session_id, approval_id, decision, grant_scope }),
  },
  resources: {
    open: (url: string, purpose?: BrowserPurpose | 'external'): Promise<void> => ipcRenderer.invoke('desktop:resource-open', url, purpose),
    saveBytes: (filename: string, bytes: Uint8Array): Promise<SaveResult> => ipcRenderer.invoke('desktop:save-bytes', filename, bytes),
  },
})
