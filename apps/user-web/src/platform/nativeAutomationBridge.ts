import { cloneQuestionAnswers } from './cloneQuestionAnswers'
import type {
  CodePermissionMode,
  DshExecutionEvent,
  DshPendingApproval,
  DshPendingQuestion,
  DshQuestionAnswer,
  DshTurnCancelResult,
  SaveResult,
} from './types'
import type {
  CuaPermissionKind,
  CuaStatusSnapshot,
  DshNativeSession,
  NativeBrowserBounds,
  NativeBrowserSessionState,
} from './nativeAutomationTypes'

function rawElectron(): Record<string, any> | null {
  if (typeof window === 'undefined') return null
  return ((window as unknown as { __ASKAI_ELECTRON__?: Record<string, any> }).__ASKAI_ELECTRON__) ?? null
}

/** null means no local owner bridge, false means a local stop is unconfirmed. */
export async function recoverDesktopTurn(
  native: boolean, conversationId: string, messageId: string, stop: boolean,
): Promise<boolean | null> {
  const bridge = rawElectron()
  const session = native ? bridge?.dshNativeSession : bridge?.dshCodeSession
  if (!session?.recover) return null
  return await session.recover(conversationId, messageId, stop)
}

function emptyBrowserState(sessionId = 'default'): NativeBrowserSessionState {
  return {
    sessionId,
    open: false,
    visible: false,
    activeTabId: null,
    url: 'about:blank',
    title: '',
    loading: false,
    canGoBack: false,
    canGoForward: false,
    tabs: [],
  }
}

export function hasNativeDesktopAutomation(): boolean {
  const bridge = rawElectron()
  return Boolean(bridge?.embeddedBrowser && bridge?.dshNativeSession)
}

export const nativeEmbeddedBrowser = {
  getState: async (sessionId?: string): Promise<NativeBrowserSessionState> =>
    rawElectron()?.embeddedBrowser?.getState(sessionId) ?? emptyBrowserState(sessionId),
  focusSession: async (sessionId: string): Promise<NativeBrowserSessionState> =>
    rawElectron()?.embeddedBrowser?.focusSession(sessionId) ?? emptyBrowserState(sessionId),
  open: async (sessionId: string, url?: string): Promise<NativeBrowserSessionState> =>
    rawElectron()?.embeddedBrowser?.open(sessionId, url) ?? emptyBrowserState(sessionId),
  closePane: async (sessionId: string): Promise<NativeBrowserSessionState> =>
    rawElectron()?.embeddedBrowser?.closePane(sessionId) ?? emptyBrowserState(sessionId),
  setBounds: async (sessionId: string, bounds: NativeBrowserBounds): Promise<NativeBrowserSessionState> =>
    rawElectron()?.embeddedBrowser?.setBounds(sessionId, bounds) ?? emptyBrowserState(sessionId),
  navigate: async (sessionId: string, url: string): Promise<NativeBrowserSessionState> =>
    rawElectron()?.embeddedBrowser?.navigate(sessionId, url) ?? emptyBrowserState(sessionId),
  goBack: async (sessionId: string): Promise<NativeBrowserSessionState> =>
    rawElectron()?.embeddedBrowser?.goBack(sessionId) ?? emptyBrowserState(sessionId),
  goForward: async (sessionId: string): Promise<NativeBrowserSessionState> =>
    rawElectron()?.embeddedBrowser?.goForward(sessionId) ?? emptyBrowserState(sessionId),
  reload: async (sessionId: string): Promise<NativeBrowserSessionState> =>
    rawElectron()?.embeddedBrowser?.reload(sessionId) ?? emptyBrowserState(sessionId),
  newTab: async (sessionId: string, url?: string): Promise<NativeBrowserSessionState> =>
    rawElectron()?.embeddedBrowser?.newTab(sessionId, url) ?? emptyBrowserState(sessionId),
  selectTab: async (sessionId: string, tabId: string): Promise<NativeBrowserSessionState> =>
    rawElectron()?.embeddedBrowser?.selectTab(sessionId, tabId) ?? emptyBrowserState(sessionId),
  closeTab: async (sessionId: string, tabId: string): Promise<NativeBrowserSessionState> =>
    rawElectron()?.embeddedBrowser?.closeTab(sessionId, tabId) ?? emptyBrowserState(sessionId),
  clearProfile: async (): Promise<{ ok: boolean }> =>
    rawElectron()?.embeddedBrowser?.clearProfile() ?? { ok: false },
  onState: (listener: (state: NativeBrowserSessionState) => void): (() => void) =>
    rawElectron()?.embeddedBrowser?.onState(listener) ?? (() => {}),
}

export const nativeDshSession = {
  create: async (
    draftId: string,
    title: string,
    modelId?: string,
    permissionMode: CodePermissionMode = 'ask',
  ): Promise<DshNativeSession> => {
    const api = rawElectron()?.dshNativeSession
    if (!api) throw new Error('Desktop Native Session bridge is unavailable')
    return await api.create(draftId, title, modelId, permissionMode)
  },
  attach: async (conversationId: string, model?: string, prepare?: boolean): Promise<DshNativeSession | null> =>
    rawElectron()?.dshNativeSession?.attach(conversationId, model, prepare) ?? null,
  send: async (
    sessionId: string,
    text: string,
    permissionMode: CodePermissionMode = 'ask',
    selectedSkillId?: string,
    reasoningLevel?: string,
  ): Promise<{ accepted: boolean; messageId: string }> => {
    const api = rawElectron()?.dshNativeSession
    if (!api) throw new Error('Desktop Native Session bridge is unavailable')
    return await api.send(sessionId, text, permissionMode, selectedSkillId, reasoningLevel)
  },
  cancel: async (sessionId: string, expected?: string): Promise<DshTurnCancelResult> => {
    const api = rawElectron()?.dshNativeSession
    if (!api) throw new Error('Desktop Native Session bridge is unavailable')
    return await api.cancel(sessionId, expected)
  },
  subscribe: async (sessionId: string, after = -1): Promise<{ subscribed: boolean }> =>
    rawElectron()?.dshNativeSession?.subscribe(sessionId, after) ?? { subscribed: false },
  unsubscribe: async (sessionId: string): Promise<{ unsubscribed: boolean }> =>
    rawElectron()?.dshNativeSession?.unsubscribe(sessionId) ?? { unsubscribed: true },
  onEvent: (listener: (sessionId: string, event: DshExecutionEvent) => void): (() => void) =>
    rawElectron()?.dshNativeSession?.onEvent(listener) ?? (() => {}),
  approvals: async (sessionId: string): Promise<DshPendingApproval[]> =>
    rawElectron()?.dshNativeSession?.approvals(sessionId) ?? [],
  decideApproval: async (
    sessionId: string,
    approvalId: string,
    decision: 'approved' | 'rejected',
    grantScope: 'once' | 'session',
  ): Promise<unknown> =>
    rawElectron()?.dshNativeSession?.decideApproval(sessionId, approvalId, decision, grantScope),
  questions: async (sessionId: string): Promise<DshPendingQuestion[]> => {
    const raw = await rawElectron()?.dshNativeSession?.questions(sessionId)
    return Array.isArray(raw) ? raw : Array.isArray(raw?.questions) ? raw.questions : []
  },
  answerQuestion: async (
    sessionId: string,
    questionId: string,
    answers: DshQuestionAnswer[],
  ): Promise<unknown> =>
    rawElectron()?.dshNativeSession?.answerQuestion(sessionId, questionId, cloneQuestionAnswers(answers)),
  openPresentedFile: async (sessionId: string, artifactId: string, filename?: string): Promise<{ opened: boolean }> =>
    rawElectron()?.dshNativeSession?.openPresentedFile(sessionId, artifactId, filename) ?? { opened: false },
  savePresentedFile: async (sessionId: string, artifactId: string, filename?: string): Promise<SaveResult> =>
    rawElectron()?.dshNativeSession?.savePresentedFile(sessionId, artifactId, filename) ?? { saved: false },
  readPresentedText: async (sessionId: string, artifactId: string, filename?: string): Promise<{ text: string; filename: string }> =>
    rawElectron()?.dshNativeSession?.readPresentedText(sessionId, artifactId, filename) ?? { text: '', filename: '' },
}

export const nativeCuaPermissions = {
  status: async (modelId?: string): Promise<CuaStatusSnapshot> =>
    rawElectron()?.cuaPermissions?.status(modelId) ?? {
      supported: false,
      platform: 'web',
      provider: null,
      ptcPersistent: false,
      systemStatus: null,
      applications: { allowedApps: [], blockedApps: [], durable: false },
      applicationIcons: {},
    },
  requestPermission: async (permission: CuaPermissionKind, locale?: string, modelId?: string) =>
    rawElectron()?.cuaPermissions?.requestPermission(permission, locale, modelId),
  openSettings: async (permission: CuaPermissionKind, locale?: string, modelId?: string) =>
    rawElectron()?.cuaPermissions?.openSettings(permission, locale, modelId),
  revokeApp: async (id: string, modelId?: string) =>
    rawElectron()?.cuaPermissions?.revokeApp(id, modelId),
  retryApp: async (id: string, modelId?: string) =>
    rawElectron()?.cuaPermissions?.retryApp(id, modelId),
  relaunchApp: async (): Promise<{ relaunching: boolean }> =>
    rawElectron()?.cuaPermissions?.relaunchApp?.() ?? { relaunching: false },
}
