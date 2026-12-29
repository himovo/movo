import type { ProjectCatalog } from './project_catalog'
import { dialog, ipcMain, shell, type BrowserWindow } from 'electron'
import { copyFile } from 'node:fs/promises'
import { readPresentedFileText } from './presented_file_text'
import { basename } from 'node:path'
import type { DesktopCodeRuntime } from './desktop_code_runtime'
import type { ProjectTerminalManager } from './project_terminal_manager'
import { createWorkspaceSelectionTrace } from './workspace_selection_trace'
import { openCodePermissionConfig, validateCodePermissionConfig } from './code_permission_config'
import type { CodePermissionMode } from '../../shared/contracts'

interface WorkspaceRequest { model_id?: string }
interface WorkspaceMutation extends WorkspaceRequest { workspace_id: string }

export function registerDshWorkspaceIpc(window: BrowserWindow, runtime: DesktopCodeRuntime, terminals: ProjectTerminalManager, catalog: ProjectCatalog): () => void {
  const subscriptions = new Map<string, () => void>()
  const clearAccountState = () => {
    for (const dispose of subscriptions.values()) dispose()
    subscriptions.clear()
    terminals.closeAll()
    runtime.clearAccountState()
  }
  const disposeTerminalEvents = terminals.onEvent(event => {
    if (!window.isDestroyed()) window.webContents.send('desktop:dsh-project-terminal-event', event)
  })
  ipcMain.handle('desktop:project-snapshot', (_event, identity: string, token: string) => catalog.snapshot(identity, token))
  ipcMain.handle('desktop:dsh-workspace-prewarm', (_event, id: string, model: string) => runtime.prewarm(id, model))
  ipcMain.handle('desktop:dsh-workspaces-list', (_event, input: WorkspaceRequest = {}) =>
    runtime.listWorkspaces(input.model_id))
  ipcMain.handle('desktop:dsh-workspace-select', async (_event, input: WorkspaceRequest & { replace?: string } = {}) => {
    const trace = createWorkspaceSelectionTrace()
    const accountVersion = runtime.accountStateVersion()
    trace('dialog-opening')
    try {
      const selected = await dialog.showOpenDialog(window, { properties: ['openDirectory', 'createDirectory'] })
      if (selected.canceled || selected.filePaths.length !== 1) {
        trace('dialog-cancelled')
        return null
      }
      if (accountVersion !== runtime.accountStateVersion()) throw new Error('Desktop account changed while choosing the project folder')
      trace('dialog-selected')
      const workspace = await catalog.select(selected.filePaths[0], input.replace)
      trace('completed')
      return workspace
    } catch (error) {
      trace('failed', error)
      throw error
    }
  })
  ipcMain.handle('desktop:dsh-workspace-rename', (_event, input: WorkspaceMutation & { title: string }) =>
    runtime.renameWorkspace(input.workspace_id, input.title, input.model_id))
  ipcMain.handle('desktop:dsh-workspace-delete', (_event, input: WorkspaceMutation) =>
    runtime.deleteWorkspace(input.workspace_id, input.model_id))
  ipcMain.handle('desktop:dsh-workspace-branches', (_event, input: WorkspaceMutation) =>
    runtime.listWorkspaceBranches(input.workspace_id, input.model_id))
  ipcMain.handle('desktop:dsh-workspace-branch-switch', (_event, input: WorkspaceMutation & { full_ref: string }) =>
    runtime.switchWorkspaceBranch(input.workspace_id, input.full_ref, input.model_id))
  ipcMain.handle('desktop:dsh-workspace-branch-create', (_event, input: WorkspaceMutation & { name: string; source_ref?: string }) =>
    runtime.createWorkspaceBranch(input.workspace_id, input.name, input.source_ref || 'HEAD', input.model_id))
  ipcMain.handle('desktop:dsh-code-session-create', (_event, input: WorkspaceMutation & { draft_id: string; title: string; use_worktree?: boolean; source_ref?: string; permission_mode?: CodePermissionMode }) =>
    runtime.createSession(input.workspace_id, input.model_id, input.draft_id, input.title, input.use_worktree === true, input.source_ref || 'HEAD', input.permission_mode || 'ask'))
  ipcMain.handle('desktop:code-history', (_event, id: string, tasks: string[]) => runtime.codeHistory(id, tasks))
  ipcMain.handle('desktop:history-preset', (_event, id: string) => runtime.historyPreset(id))
  ipcMain.handle('desktop:dsh-code-session-attach', (_event, input: { conversation_id: string; model?: string; prepare?: boolean }) =>
    runtime.attachConversation(input.conversation_id, input.model, input.prepare))
  ipcMain.handle('desktop:dsh-code-session-send', (_event, input: { session_id: string; text: string; permission_mode?: CodePermissionMode; selected_skill_id?: string; reasoning_level?: string; attachments?: Array<{ name: string; mediaType: string; data: Uint8Array }> }) =>
    runtime.send(input.session_id, input.text, input.permission_mode || 'ask', input.selected_skill_id, input.attachments, input.reasoning_level))
  ipcMain.handle('desktop:dsh-presented-file-open', async (_event, input: { session_id: string; artifact_id: string }) => {
    const path = await runtime.presentedFile(input.session_id, input.artifact_id)
    const error = await shell.openPath(path)
    if (error) throw new Error(error)
    return { opened: true }
  })
  ipcMain.handle('desktop:dsh-presented-file-save', async (_event, input: { session_id: string; artifact_id: string }) => {
    const path = await runtime.presentedFile(input.session_id, input.artifact_id)
    const selected = await dialog.showSaveDialog(window, { defaultPath: basename(path) })
    if (selected.canceled || !selected.filePath) return { saved: false }
    await runtime.assertSessionAccess(input.session_id)
    await copyFile(path, selected.filePath)
    return { saved: true }
  })
  ipcMain.handle('desktop:dsh-presented-file-text', async (_event, input: { session_id: string; artifact_id: string }) => {
    const path = await runtime.presentedFile(input.session_id, input.artifact_id)
    return readPresentedFileText(path)
  })
  ipcMain.handle('desktop:dsh-code-permission-config-open', () => openCodePermissionConfig())
  ipcMain.handle('desktop:dsh-code-permission-config-validate', () => validateCodePermissionConfig())
  ipcMain.handle('desktop:dsh-code-session-recover', (event, input: { conversationId: string; messageId: string; stop: boolean }) => {
    if (event.sender !== window.webContents) throw new Error('Unauthorized desktop caller')
    return runtime.recover(input)
  })
  ipcMain.handle('desktop:dsh-code-session-cancel', (_event, input: { session_id: string; expected?: string }) =>
    runtime.cancel(input.session_id, undefined, input.expected))
  ipcMain.handle('desktop:dsh-code-session-events-subscribe', async (_event, input: { session_id: string; after?: number }) => {
    await runtime.assertSessionAccess(input.session_id)
    subscriptions.get(input.session_id)?.()
    subscriptions.set(input.session_id, runtime.subscribe(input.session_id, input.after ?? -1, event => {
      if (!window.isDestroyed()) window.webContents.send('desktop:dsh-code-session-event', input.session_id, event)
    }))
    return { subscribed: true }
  })
  ipcMain.handle('desktop:dsh-code-session-events-unsubscribe', (_event, input: { session_id: string }) => {
    subscriptions.get(input.session_id)?.()
    subscriptions.delete(input.session_id)
    return { unsubscribed: true }
  })
  ipcMain.handle('desktop:dsh-code-session-approvals', (_event, input: { session_id: string }) =>
    runtime.pendingApprovals(input.session_id))
  ipcMain.handle('desktop:dsh-code-session-questions', (_event, input: { session_id: string }) =>
    runtime.pendingQuestions(input.session_id))
  ipcMain.handle('desktop:dsh-code-session-question-answer', (
    _event, input: { session_id: string; question_id: string; answers: Array<{ id: string; selected: string[]; custom?: string }> },
  ) => runtime.answerQuestion(input.session_id, input.question_id, input.answers))
  ipcMain.handle('desktop:dsh-code-session-inspect', (_event, input: { session_id: string }) =>
    runtime.inspect(input.session_id))
  ipcMain.handle('desktop:dsh-code-workspace-summary', (_event, input: { session_id: string }) =>
    runtime.inspectSummary(input.session_id))
  ipcMain.handle('desktop:dsh-code-directory-list', (_event, input: { session_id: string; path?: string }) =>
    runtime.listDirectory(input.session_id, input.path || ''))
  ipcMain.handle('desktop:dsh-code-file-preview', (_event, input: { session_id: string; path: string }) =>
    runtime.previewFile(input.session_id, input.path))
  ipcMain.handle('desktop:dsh-code-file-diff', (_event, input: { session_id: string; path: string }) =>
    runtime.fileDiff(input.session_id, input.path))
  ipcMain.handle('desktop:dsh-code-workspace-commit', (_event, input: { session_id: string; message: string; push?: boolean; branch_name?: string }) =>
    runtime.commitChanges(input.session_id, input.message, input.push === true, input.branch_name))
  ipcMain.handle('desktop:dsh-code-workspace-push', (_event, input: { session_id: string; expected_commit_hash?: string }) =>
    runtime.pushChanges(input.session_id, input.expected_commit_hash))
  ipcMain.handle('desktop:dsh-code-task-changes-latest', (_event, input: { session_id: string }) =>
    runtime.latestTaskChanges(input.session_id))
  ipcMain.handle('desktop:dsh-code-task-changes-undo', (_event, input: { session_id: string; task_id: string }) =>
    runtime.undoTaskChanges(input.session_id, input.task_id))
  ipcMain.handle('desktop:dsh-code-task-file-diff', (_event, input: { session_id: string; task_id: string; path: string }) =>
    runtime.taskFileDiff(input.session_id, input.task_id, input.path))
  ipcMain.handle('desktop:dsh-project-terminal-create', (_event, input: { session_id: string; cols?: number; rows?: number }) =>
    terminals.create(input.session_id, input.cols, input.rows))
  ipcMain.handle('desktop:dsh-project-terminal-write', async (_event, input: { terminal_id: string; data: string }) => {
    await runtime.assertSessionAccess(terminals.sessionId(input.terminal_id))
    terminals.write(input.terminal_id, input.data); return { written: true }
  })
  ipcMain.handle('desktop:dsh-project-terminal-resize', (_event, input: { terminal_id: string; cols: number; rows: number }) => {
    terminals.resize(input.terminal_id, input.cols, input.rows); return { resized: true }
  })
  ipcMain.handle('desktop:dsh-project-terminal-close', (_event, input: { terminal_id: string }) => {
    terminals.close(input.terminal_id); return { closed: true }
  })
  ipcMain.handle('desktop:dsh-code-session-approval-decide', (
    _event, input: { session_id: string; approval_id: string; decision: 'approved' | 'rejected'; grant_scope: 'once' | 'session' },
  ) => runtime.decideApproval(input.session_id, input.approval_id, input.decision, input.grant_scope))
  window.once('closed', () => {
    clearAccountState()
    disposeTerminalEvents()
  })
  return clearAccountState
}
