import type { BrowserPurpose, DesktopUpdateState, DshCodeSession, DshDirectoryEntry, DshExecutionEvent, DshFileDiff, DshFilePreview, DshGitBranchSnapshot, DshGitCommitResult, DshGitPushResult, DshPendingApproval, DshTaskChangeSet, DshTaskFileDiff, DshTerminalEvent, DshTurnCancelResult, DshWorkspace, DshWorkspaceInspection, DshWorkspaceSummary, EnterpriseConnectionResult, PlatformCapabilities, SaveResult, Settings } from './types'
import { cloneQuestionAnswers } from './cloneQuestionAnswers'

interface ElectronApi {
  authorizeSso(url: string, state: string): Promise<string | null>
  pluginUi: { relay(url: string): Promise<string> }
  compatibility: {
    state(): Promise<import('./types').DesktopCompatibilityState>
    check(): Promise<import('./types').DesktopCompatibilityState>
    onState(listener: (state: import('./types').DesktopCompatibilityState) => void): () => void
  }
  settings: { get(): Promise<Settings>; update(next: Settings): Promise<Settings> }
  enterprise: { connect(address: string): Promise<EnterpriseConnectionResult> }
  updates: {
    state(): Promise<DesktopUpdateState>
    check(): Promise<DesktopUpdateState>
    download(): Promise<DesktopUpdateState>
    install(): Promise<{ installing: boolean }>
    onState(listener: (state: DesktopUpdateState) => void): () => void
  }
  dshWorkspace: {
    prewarm?(id: string, model: string): Promise<void>
    snapshot?(identity: string, token: string): Promise<{ bindings: import('../api/sessions').DesktopProject[]; workspaces: DshWorkspace[] }>
    relocate(id: string): Promise<DshWorkspace | null>
    list(modelId?: string): Promise<DshWorkspace[]>
    select(modelId?: string): Promise<DshWorkspace | null>
    rename(workspaceId: string, title: string, modelId?: string): Promise<DshWorkspace>
    delete(workspaceId: string, modelId?: string): Promise<boolean>
    branches(workspaceId: string, modelId?: string): Promise<DshGitBranchSnapshot>
    switchBranch(workspaceId: string, fullRef: string, modelId?: string): Promise<DshGitBranchSnapshot>
    createBranch(workspaceId: string, name: string, sourceRef?: string, modelId?: string): Promise<DshGitBranchSnapshot>
    createCodeSession(workspaceId: string, draftId: string, title: string, modelId?: string, useWorktree?: boolean, sourceRef?: string, permissionMode?: import('./types').CodePermissionMode): Promise<DshCodeSession>
  }
  dshCodeSession: {
    openPresentedFile(sessionId: string, artifactId: string, filename?: string): Promise<{ opened: boolean }>
    savePresentedFile(sessionId: string, artifactId: string, filename?: string): Promise<{ saved: boolean }>
    readPresentedText(sessionId: string, artifactId: string, filename?: string): Promise<{ text: string; filename: string }>
    codeHistory?(id: string, tasks: string[]): Promise<{ sessionId: string; changes: DshTaskChangeSet[] } | null>
    historyPreset?(id: string): Promise<string | null>
    attach(conversationId: string, model?: string, prepare?: boolean): Promise<DshCodeSession | null>
    send(sessionId: string, text: string, permissionMode?: import('./types').CodePermissionMode, selectedSkillId?: string, attachments?: Array<{ name: string; mediaType: string; data: Uint8Array }>, reasoningLevel?: string): Promise<{ accepted: boolean; messageId: string }>
    openPermissionConfig(): Promise<string>
    validatePermissionConfig(): Promise<string>
    cancel(sessionId: string, expected?: string): Promise<DshTurnCancelResult>
    subscribe(sessionId: string, after?: number): Promise<{ subscribed: boolean }>
    unsubscribe(sessionId: string): Promise<{ unsubscribed: boolean }>
    onEvent(listener: (sessionId: string, event: DshExecutionEvent) => void): () => void
    approvals(sessionId: string): Promise<DshPendingApproval[]>
    questions(sessionId: string): Promise<import('./types').DshPendingQuestion[]>
    answerQuestion(sessionId: string, questionId: string, answers: import('./types').DshQuestionAnswer[]): Promise<{ answered: boolean }>
    inspect(sessionId: string): Promise<DshWorkspaceInspection>
    summary(sessionId: string): Promise<DshWorkspaceSummary>
    listDirectory(sessionId: string, path?: string): Promise<DshDirectoryEntry[]>
    previewFile(sessionId: string, path: string): Promise<DshFilePreview>
    fileDiff(sessionId: string, path: string): Promise<DshFileDiff>
    commit(sessionId: string, message: string, push?: boolean, branchName?: string, paths?: string[]): Promise<DshGitCommitResult>
    push(sessionId: string, expectedCommitHash?: string): Promise<DshGitPushResult>
    latestTaskChanges(sessionId: string): Promise<DshTaskChangeSet | null>
    undoTaskChanges(sessionId: string, taskId: string): Promise<DshTaskChangeSet>
    taskFileDiff(sessionId: string, taskId: string, path: string): Promise<DshTaskFileDiff>
    createTerminal(sessionId: string, cols?: number, rows?: number): Promise<{ terminal_id: string }>
    writeTerminal(terminalId: string, data: string): Promise<{ written: boolean }>
    resizeTerminal(terminalId: string, cols: number, rows: number): Promise<{ resized: boolean }>
    closeTerminal(terminalId: string): Promise<{ closed: boolean }>
    onTerminalEvent(listener: (event: DshTerminalEvent) => void): () => void
    decideApproval(sessionId: string, approvalId: string, decision: 'approved' | 'rejected', grantScope: 'once' | 'session'): Promise<{ decided: boolean }>
  }
  dshNativeSession?: {
    openPresentedFile(sessionId: string, artifactId: string, filename?: string): Promise<{ opened: boolean }>
    savePresentedFile(sessionId: string, artifactId: string, filename?: string): Promise<{ saved: boolean }>
    readPresentedText(sessionId: string, artifactId: string, filename?: string): Promise<{ text: string; filename: string }>
  }
  resources: {
    open(url: string, purpose?: BrowserPurpose | 'external'): Promise<void>
    saveBytes(filename: string, bytes: Uint8Array): Promise<SaveResult>
  }
}

function api(): ElectronApi {
  const value = (globalThis as any).__ASKAI_ELECTRON__ as ElectronApi | undefined
  if (!value) throw new Error('Electron desktop bridge is unavailable')
  return value
}

export const capabilities: PlatformCapabilities = {
  isDesktop: true,
  localSettings: true,
  embeddedBrowser: true,
  managedDownloads: true,
  localDshRuntime: true,
  localWorkspacePicker: true,
  codeExecution: true,
  codeInspector: true,
  workspaceFiles: true,
  workspaceChanges: true,
  projectTerminal: true,
  desktopUpdates: true,
}

export const getSettings = () => api().settings.get()
export const updateSettings = (next: Settings) => api().settings.update(next)
export const authorizeDesktopSso = (url: string, state: string) => api().authorizeSso(url, state)
export async function connectEnterpriseServer(address: string) {
  const result = await api().enterprise.connect(address).catch(async (reason: unknown) => {
    const { t } = await import('../composables/i18n')
    const code = String(reason).match(/MOVO_(ADDRESS_INVALID|CONNECTION_FAILED|SERVICE_INVALID|SETUP_REQUIRED)\b/)?.[1]
    throw new Error(t('desktop.server.' + (code || 'CONNECTION_FAILED')))
  })
  sessionStorage.removeItem('movo_sso_tenant_hint')
  return result
}
export const localizePluginUiUrl = (url: string) => api().pluginUi.relay(url)
export const getDesktopCompatibilityState = () => api().compatibility.state()
export const checkDesktopCompatibility = () => api().compatibility.check()
export const onDesktopCompatibilityState = (listener: (state: import('./types').DesktopCompatibilityState) => void) => api().compatibility.onState(listener)
export const getDesktopUpdateState = () => api().updates.state()
export const checkDesktopUpdate = () => api().updates.check()
export const downloadDesktopUpdate = () => api().updates.download()
export const installDesktopUpdate = () => api().updates.install()
export const onDesktopUpdateState = (listener: (state: DesktopUpdateState) => void) => api().updates.onState(listener)
export const listDshWorkspaces = (modelId?: string) => api().dshWorkspace.list(modelId)
export const selectDshWorkspace = (modelId?: string) => api().dshWorkspace.select(modelId)
export const renameDshWorkspace = (workspaceId: string, title: string, modelId?: string) =>
  api().dshWorkspace.rename(workspaceId, title, modelId)
export const deleteDshWorkspace = (workspaceId: string, modelId?: string) => api().dshWorkspace.delete(workspaceId, modelId)
export const listDshWorkspaceBranches = (workspaceId: string, modelId?: string) => api().dshWorkspace.branches(workspaceId, modelId)
export const switchDshWorkspaceBranch = (workspaceId: string, fullRef: string, modelId?: string) => api().dshWorkspace.switchBranch(workspaceId, fullRef, modelId)
export const createDshWorkspaceBranch = (workspaceId: string, name: string, sourceRef = 'HEAD', modelId?: string) => api().dshWorkspace.createBranch(workspaceId, name, sourceRef, modelId)
export const createDshCodeSession = (workspaceId: string, draftId: string, title: string, modelId?: string, useWorktree?: boolean, sourceRef?: string, permissionMode?: import('./types').CodePermissionMode) =>
  api().dshWorkspace.createCodeSession(workspaceId, draftId, title, modelId, useWorktree, sourceRef, permissionMode)
export const sendDshCodeTurn = (sessionId: string, text: string, permissionMode?: import('./types').CodePermissionMode, selectedSkillId?: string, attachments?: Array<{ name: string; mediaType: string; data: Uint8Array }>, reasoningLevel?: string) => api().dshCodeSession.send(sessionId, text, permissionMode, selectedSkillId, attachments, reasoningLevel)
export const openDshPresentedFile = (sessionId: string, artifactId: string, filename?: string) =>
  sessionId.startsWith('dsh-native-') && api().dshNativeSession
    ? api().dshNativeSession!.openPresentedFile(sessionId, artifactId, filename)
    : api().dshCodeSession.openPresentedFile(sessionId, artifactId, filename)
export const saveDshPresentedFile = (sessionId: string, artifactId: string, filename?: string) =>
  sessionId.startsWith('dsh-native-') && api().dshNativeSession
    ? api().dshNativeSession!.savePresentedFile(sessionId, artifactId, filename)
    : api().dshCodeSession.savePresentedFile(sessionId, artifactId, filename)
export const readDshPresentedText = (sessionId: string, artifactId: string, filename?: string) =>
  sessionId.startsWith('dsh-native-') && api().dshNativeSession
    ? api().dshNativeSession!.readPresentedText(sessionId, artifactId, filename)
    : api().dshCodeSession.readPresentedText(sessionId, artifactId, filename)
export const openDshCodePermissionConfig = () => api().dshCodeSession.openPermissionConfig()
export const validateDshCodePermissionConfig = () => api().dshCodeSession.validatePermissionConfig()
export const codeHistory = (id: string, tasks: string[]) => api().dshCodeSession.codeHistory?.(id, tasks)
export const historyPreset = async (id: string) => api().dshCodeSession.historyPreset?.(id) ?? null
export const attachDshCodeConversation = (conversationId: string, model?: string, prepare?: boolean) => api().dshCodeSession.attach(conversationId, model, prepare)
export const cancelDshCodeTurn = (sessionId: string, expected?: string) => api().dshCodeSession.cancel(sessionId, expected)
export const subscribeDshCodeEvents = (sessionId: string, after?: number) => api().dshCodeSession.subscribe(sessionId, after)
export const unsubscribeDshCodeEvents = (sessionId: string) => api().dshCodeSession.unsubscribe(sessionId)
export const onDshCodeEvent = (listener: (sessionId: string, event: DshExecutionEvent) => void) => api().dshCodeSession.onEvent(listener)
export const listDshCodeApprovals = (sessionId: string) => api().dshCodeSession.approvals(sessionId)
export const listDshCodeQuestions = (sessionId: string) => api().dshCodeSession.questions(sessionId)
export const answerDshCodeQuestion = (sessionId: string, questionId: string, answers: import('./types').DshQuestionAnswer[]) =>
  api().dshCodeSession.answerQuestion(sessionId, questionId, cloneQuestionAnswers(answers))
export const inspectDshCodeWorkspace = (sessionId: string) => api().dshCodeSession.inspect(sessionId)
export const getDshWorkspaceSummary = (sessionId: string) => api().dshCodeSession.summary(sessionId)
export const listDshWorkspaceDirectory = (sessionId: string, path = '') => api().dshCodeSession.listDirectory(sessionId, path)
export const previewDshWorkspaceFile = (sessionId: string, path: string) => api().dshCodeSession.previewFile(sessionId, path)
export const getDshWorkspaceFileDiff = (sessionId: string, path: string) => api().dshCodeSession.fileDiff(sessionId, path)
export const commitDshWorkspaceChanges = (sessionId: string, message: string, push = false, branchName?: string, paths?: string[]) => api().dshCodeSession.commit(sessionId, message, push, branchName, paths)
export const pushDshWorkspaceChanges = (sessionId: string, expectedCommitHash?: string) => api().dshCodeSession.push(sessionId, expectedCommitHash)
export const getLatestDshTaskChanges = (sessionId: string) => api().dshCodeSession.latestTaskChanges(sessionId)
export const undoDshTaskChanges = (sessionId: string, taskId: string) => api().dshCodeSession.undoTaskChanges(sessionId, taskId)
export const getDshTaskFileDiff = (sessionId: string, taskId: string, path: string) => api().dshCodeSession.taskFileDiff(sessionId, taskId, path)
export const createDshProjectTerminal = (sessionId: string, cols?: number, rows?: number) => api().dshCodeSession.createTerminal(sessionId, cols, rows)
export const writeDshProjectTerminal = (terminalId: string, data: string) => api().dshCodeSession.writeTerminal(terminalId, data)
export const resizeDshProjectTerminal = (terminalId: string, cols: number, rows: number) => api().dshCodeSession.resizeTerminal(terminalId, cols, rows)
export const closeDshProjectTerminal = (terminalId: string) => api().dshCodeSession.closeTerminal(terminalId)
export const onDshProjectTerminalEvent = (listener: (event: DshTerminalEvent) => void) => api().dshCodeSession.onTerminalEvent(listener)
export const decideDshCodeApproval = (sessionId: string, approvalId: string, decision: 'approved' | 'rejected', grantScope: 'once' | 'session') =>
  api().dshCodeSession.decideApproval(sessionId, approvalId, decision, grantScope)
export const openResource = (url: string, purpose?: BrowserPurpose | 'external') => api().resources.open(url, purpose)
export const saveBytes = (filename: string, bytes: Uint8Array) => api().resources.saveBytes(filename, bytes)

export const desktopProjectSnapshot = (identity: string, token: string) => api().dshWorkspace.snapshot?.(identity, token)
export const relocateProject = (id: string) => api().dshWorkspace.relocate(id)
export async function prewarmDshWorkspace(id: string, model: string) { await api().dshWorkspace.prewarm?.(id, model) }
