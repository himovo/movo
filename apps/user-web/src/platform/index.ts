// Platform adapter: one API surface; picks Electron or web at runtime.

import type { BrowserBounds, BrowserPurpose, DesktopUpdateState, DshCodeSession, DshDirectoryEntry, DshExecutionEvent, DshFileDiff, DshFilePreview, DshGitBranchSnapshot, DshGitCommitResult, DshGitPushResult, DshPendingApproval, DshTaskChangeSet, DshTaskFileDiff, DshTerminalEvent, DshTurnCancelResult, DshWorkspace, DshWorkspaceInspection, DshWorkspaceSummary, EnterpriseConnectionResult, PlatformCapabilities, SaveResult, Settings } from './types'
import * as web from './web'
import * as electron from './electron'

if (import.meta.env.DEV && new URLSearchParams(globalThis.location?.search || '').has('desktop-ui-contract')) {
  const { installDesktopUiTestHarness } = await import('./desktopUiTestHarness')
  installDesktopUiTestHarness()
}

function runningInElectron(): boolean {
  return typeof (globalThis as any)?.__ASKAI_ELECTRON__ !== 'undefined'
}

// A lazy adapter can import shared helpers from this entry chunk and deadlock its top-level await.
const impl = runningInElectron() ? electron : web

export const capabilities: PlatformCapabilities = impl.capabilities
export const localizePluginUiUrl: (url: string) => Promise<string> = impl.localizePluginUiUrl
export const getSettings: () => Promise<Settings> = impl.getSettings
export const updateSettings: (next: Settings) => Promise<Settings> = impl.updateSettings
export const connectEnterpriseServer: (address: string) => Promise<EnterpriseConnectionResult> = impl.connectEnterpriseServer
export const getDesktopCompatibilityState: () => Promise<import('./types').DesktopCompatibilityState> = impl.getDesktopCompatibilityState
export const checkDesktopCompatibility: () => Promise<import('./types').DesktopCompatibilityState> = impl.checkDesktopCompatibility
export const onDesktopCompatibilityState: (listener: (state: import('./types').DesktopCompatibilityState) => void) => () => void = impl.onDesktopCompatibilityState
export const getDesktopUpdateState: () => Promise<DesktopUpdateState> = impl.getDesktopUpdateState
export const checkDesktopUpdate: () => Promise<DesktopUpdateState> = impl.checkDesktopUpdate
export const downloadDesktopUpdate: () => Promise<DesktopUpdateState> = impl.downloadDesktopUpdate
export const installDesktopUpdate: () => Promise<{ installing: boolean }> = impl.installDesktopUpdate
export const onDesktopUpdateState: (listener: (state: DesktopUpdateState) => void) => () => void = impl.onDesktopUpdateState
export const listDshWorkspaces: (modelId?: string) => Promise<DshWorkspace[]> = impl.listDshWorkspaces
export const selectDshWorkspace: (modelId?: string) => Promise<DshWorkspace | null> = impl.selectDshWorkspace
export const renameDshWorkspace: (workspaceId: string, title: string, modelId?: string) => Promise<DshWorkspace> = impl.renameDshWorkspace
export const deleteDshWorkspace: (workspaceId: string, modelId?: string) => Promise<boolean> = impl.deleteDshWorkspace
export const listDshWorkspaceBranches: (workspaceId: string, modelId?: string) => Promise<DshGitBranchSnapshot> = impl.listDshWorkspaceBranches
export const switchDshWorkspaceBranch: (workspaceId: string, fullRef: string, modelId?: string) => Promise<DshGitBranchSnapshot> = impl.switchDshWorkspaceBranch
export const createDshWorkspaceBranch: (workspaceId: string, name: string, sourceRef?: string, modelId?: string) => Promise<DshGitBranchSnapshot> = impl.createDshWorkspaceBranch
export const createDshCodeSession: (workspaceId: string, draftId: string, title: string, modelId?: string, useWorktree?: boolean, sourceRef?: string, permissionMode?: import('./types').CodePermissionMode) => Promise<DshCodeSession> = impl.createDshCodeSession
export const sendDshCodeTurn: (sessionId: string, text: string, permissionMode?: import('./types').CodePermissionMode, selectedSkillId?: string, attachments?: Array<{ name: string; mediaType: string; data: Uint8Array }>, reasoningLevel?: string) => Promise<{ accepted: boolean; messageId: string }> = impl.sendDshCodeTurn
export const openDshPresentedFile: (sessionId: string, artifactId: string, filename?: string) => Promise<{ opened: boolean }> = impl.openDshPresentedFile
export const saveDshPresentedFile: (sessionId: string, artifactId: string, filename?: string) => Promise<{ saved: boolean }> = impl.saveDshPresentedFile
export const readDshPresentedText: (sessionId: string, artifactId: string, filename?: string) => Promise<{ text: string; filename: string }> = impl.readDshPresentedText
export const openDshCodePermissionConfig: () => Promise<string> = impl.openDshCodePermissionConfig
export const validateDshCodePermissionConfig: () => Promise<string> = impl.validateDshCodePermissionConfig
export const codeHistory = impl.codeHistory
export const historyPreset = impl.historyPreset
export const attachDshCodeConversation: (conversationId: string, model?: string, prepare?: boolean) => Promise<DshCodeSession | null> = impl.attachDshCodeConversation
export const cancelDshCodeTurn: (sessionId: string, expected?: string) => Promise<DshTurnCancelResult> = impl.cancelDshCodeTurn
export const subscribeDshCodeEvents: (sessionId: string, after?: number) => Promise<{ subscribed: boolean }> = impl.subscribeDshCodeEvents
export const unsubscribeDshCodeEvents: (sessionId: string) => Promise<{ unsubscribed: boolean }> = impl.unsubscribeDshCodeEvents
export const onDshCodeEvent: (listener: (sessionId: string, event: DshExecutionEvent) => void) => () => void = impl.onDshCodeEvent
export const listDshCodeApprovals: (sessionId: string) => Promise<DshPendingApproval[]> = impl.listDshCodeApprovals
export const listDshCodeQuestions: (sessionId: string) => Promise<import('./types').DshPendingQuestion[]> = impl.listDshCodeQuestions
export const answerDshCodeQuestion: (sessionId: string, questionId: string, answers: import('./types').DshQuestionAnswer[]) => Promise<{ answered: boolean }> = impl.answerDshCodeQuestion
export const inspectDshCodeWorkspace: (sessionId: string) => Promise<DshWorkspaceInspection> = impl.inspectDshCodeWorkspace
export const getDshWorkspaceSummary: (sessionId: string) => Promise<DshWorkspaceSummary> = impl.getDshWorkspaceSummary
export const listDshWorkspaceDirectory: (sessionId: string, path?: string) => Promise<DshDirectoryEntry[]> = impl.listDshWorkspaceDirectory
export const previewDshWorkspaceFile: (sessionId: string, path: string) => Promise<DshFilePreview> = impl.previewDshWorkspaceFile
export const getDshWorkspaceFileDiff: (sessionId: string, path: string) => Promise<DshFileDiff> = impl.getDshWorkspaceFileDiff
export const commitDshWorkspaceChanges: (sessionId: string, message: string, push?: boolean, branchName?: string, paths?: string[]) => Promise<DshGitCommitResult> = impl.commitDshWorkspaceChanges
export const pushDshWorkspaceChanges: (sessionId: string, expectedCommitHash?: string) => Promise<DshGitPushResult> = impl.pushDshWorkspaceChanges
export const getLatestDshTaskChanges: (sessionId: string) => Promise<DshTaskChangeSet | null> = impl.getLatestDshTaskChanges
export const undoDshTaskChanges: (sessionId: string, taskId: string) => Promise<DshTaskChangeSet> = impl.undoDshTaskChanges
export const getDshTaskFileDiff: (sessionId: string, taskId: string, path: string) => Promise<DshTaskFileDiff> = impl.getDshTaskFileDiff
export const createDshProjectTerminal: (sessionId: string, cols?: number, rows?: number) => Promise<{ terminal_id: string }> = impl.createDshProjectTerminal
export const writeDshProjectTerminal: (terminalId: string, data: string) => Promise<{ written: boolean }> = impl.writeDshProjectTerminal
export const resizeDshProjectTerminal: (terminalId: string, cols: number, rows: number) => Promise<{ resized: boolean }> = impl.resizeDshProjectTerminal
export const closeDshProjectTerminal: (terminalId: string) => Promise<{ closed: boolean }> = impl.closeDshProjectTerminal
export const onDshProjectTerminalEvent: (listener: (event: DshTerminalEvent) => void) => () => void = impl.onDshProjectTerminalEvent
export const decideDshCodeApproval: (sessionId: string, approvalId: string, decision: 'approved' | 'rejected', grantScope: 'once' | 'session') => Promise<{ decided: boolean }> = impl.decideDshCodeApproval
export const openResource: (url: string, purpose?: BrowserPurpose | 'external') => Promise<void> = impl.openResource
export const saveBytes: (filename: string, bytes: Uint8Array) => Promise<SaveResult> = impl.saveBytes

export type { BrowserBounds, BrowserPurpose, DesktopCompatibilityState, DesktopUpdatePhase, DesktopUpdateState, DshCodeSession, DshDirectoryEntry, DshExecutionEvent, DshFileDiff, DshFilePreview, DshGitBranchRef, DshGitBranchSnapshot, DshGitCommitResult, DshGitPushResult, DshPendingApproval, DshTaskChangeSet, DshTaskFileDiff, DshTerminalEvent, DshTurnCancelResult, DshWorkspace, DshWorkspaceInspection, DshWorkspaceSummary, EnterpriseConnectionResult, PlatformCapabilities, SaveResult, Settings } from './types'
export * from './nativeAutomationTypes'
export * from './nativeAutomationBridge'

export const desktopProjectSnapshot = impl.desktopProjectSnapshot
export const relocateProject = impl.relocateProject
export const prewarmDshWorkspace = impl.prewarmDshWorkspace
