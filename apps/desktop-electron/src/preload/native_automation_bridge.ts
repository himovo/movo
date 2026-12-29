import { steeringBridge } from './steering'
import { ipcRenderer } from 'electron'
import type {
  CodePermissionMode,
  CuaPermissionKind,
  CuaStatusSnapshot,
  DshExecutionEvent,
  DshNativeSession,
  DshPendingApproval,
  DshTurnCancelResult,
  EmbeddedBrowserBounds,
  EmbeddedBrowserSessionState,
  SaveResult,
} from '../shared/contracts'

export function createNativeAutomationPreloadBridge() {
  return {
    embeddedBrowser: {
      getState: (sessionId?: string): Promise<EmbeddedBrowserSessionState> =>
        ipcRenderer.invoke('desktop:embedded-browser-get-state', sessionId),
      focusSession: (sessionId: string): Promise<EmbeddedBrowserSessionState> =>
        ipcRenderer.invoke('desktop:embedded-browser-focus-session', sessionId),
      open: (sessionId: string, url?: string): Promise<EmbeddedBrowserSessionState> =>
        ipcRenderer.invoke('desktop:embedded-browser-open', { sessionId, url }),
      closePane: (sessionId: string): Promise<EmbeddedBrowserSessionState> =>
        ipcRenderer.invoke('desktop:embedded-browser-close-pane', sessionId),
      setBounds: (sessionId: string, bounds: EmbeddedBrowserBounds): Promise<EmbeddedBrowserSessionState> =>
        ipcRenderer.invoke('desktop:embedded-browser-set-bounds', { sessionId, bounds }),
      navigate: (sessionId: string, url: string): Promise<EmbeddedBrowserSessionState> =>
        ipcRenderer.invoke('desktop:embedded-browser-navigate', { sessionId, url }),
      goBack: (sessionId: string): Promise<EmbeddedBrowserSessionState> =>
        ipcRenderer.invoke('desktop:embedded-browser-go-back', sessionId),
      goForward: (sessionId: string): Promise<EmbeddedBrowserSessionState> =>
        ipcRenderer.invoke('desktop:embedded-browser-go-forward', sessionId),
      reload: (sessionId: string): Promise<EmbeddedBrowserSessionState> =>
        ipcRenderer.invoke('desktop:embedded-browser-reload', sessionId),
      newTab: (sessionId: string, url?: string): Promise<EmbeddedBrowserSessionState> =>
        ipcRenderer.invoke('desktop:embedded-browser-new-tab', { sessionId, url }),
      selectTab: (sessionId: string, tabId: string): Promise<EmbeddedBrowserSessionState> =>
        ipcRenderer.invoke('desktop:embedded-browser-select-tab', { sessionId, tabId }),
      closeTab: (sessionId: string, tabId: string): Promise<EmbeddedBrowserSessionState> =>
        ipcRenderer.invoke('desktop:embedded-browser-close-tab', { sessionId, tabId }),
      clearProfile: (): Promise<{ ok: boolean }> =>
        ipcRenderer.invoke('desktop:embedded-browser-clear-profile'),
      onState: (listener: (state: EmbeddedBrowserSessionState) => void) => {
        const handler = (_event: unknown, state: EmbeddedBrowserSessionState) => listener(state)
        ipcRenderer.on('desktop:embedded-browser-state', handler)
        return () => ipcRenderer.removeListener('desktop:embedded-browser-state', handler)
      },
    },
    dshNativeSession: {
      ...steeringBridge('native'),
      create: (
        draft_id: string,
        title: string,
        model_id?: string,
        permission_mode: CodePermissionMode = 'ask',
      ): Promise<DshNativeSession> =>
        ipcRenderer.invoke('desktop:dsh-native-session-create', { draft_id, title, model_id, permission_mode }),
      attach: (conversation_id: string, model?: string, prepare?: boolean): Promise<DshNativeSession | null> =>
        ipcRenderer.invoke('desktop:dsh-native-session-attach', { conversation_id, model, prepare }),
      send: (
        session_id: string,
        text: string,
        permission_mode: CodePermissionMode = 'ask',
        selected_skill_id?: string,
        reasoning_level?: string,
      ): Promise<{ accepted: boolean; messageId: string }> =>
        ipcRenderer.invoke('desktop:dsh-native-session-send', { session_id, text, permission_mode, selected_skill_id, reasoning_level }),
      recover: (conversationId: string, messageId: string, stop: boolean): Promise<boolean | null> =>
        ipcRenderer.invoke('desktop:dsh-native-session-recover', { conversationId, messageId, stop }),
      cancel: (session_id: string, expected?: string): Promise<DshTurnCancelResult> =>
        ipcRenderer.invoke('desktop:dsh-native-session-cancel', { session_id, expected }),
      subscribe: (session_id: string, after = -1): Promise<{ subscribed: boolean }> =>
        ipcRenderer.invoke('desktop:dsh-native-session-events-subscribe', { session_id, after }),
      unsubscribe: (session_id: string): Promise<{ unsubscribed: boolean }> =>
        ipcRenderer.invoke('desktop:dsh-native-session-events-unsubscribe', { session_id }),
      onEvent: (listener: (session_id: string, event: DshExecutionEvent) => void) => {
        const handler = (_event: unknown, session_id: string, event: DshExecutionEvent) => listener(session_id, event)
        ipcRenderer.on('desktop:dsh-native-session-event', handler)
        return () => ipcRenderer.removeListener('desktop:dsh-native-session-event', handler)
      },
      approvals: (session_id: string): Promise<DshPendingApproval[]> =>
        ipcRenderer.invoke('desktop:dsh-native-session-approvals', { session_id }),
      decideApproval: (
        session_id: string,
        approval_id: string,
        decision: 'approved' | 'rejected',
        grant_scope: 'once' | 'session',
      ) =>
        ipcRenderer.invoke('desktop:dsh-native-session-approval-decide', {
          session_id,
          approval_id,
          decision,
          grant_scope,
        }),
      questions: (session_id: string) =>
        ipcRenderer.invoke('desktop:dsh-native-session-questions', { session_id }),
      answerQuestion: (
        session_id: string,
        question_id: string,
        answers: Array<{ id: string; selected: string[]; custom?: string }>,
      ) =>
        ipcRenderer.invoke('desktop:dsh-native-session-question-answer', { session_id, question_id, answers }),
      openPresentedFile: (session_id: string, artifact_id: string, filename?: string): Promise<{ opened: boolean }> =>
        ipcRenderer.invoke('desktop:dsh-native-presented-file-open', { session_id, artifact_id, filename }),
      savePresentedFile: (session_id: string, artifact_id: string, filename?: string): Promise<SaveResult> =>
        ipcRenderer.invoke('desktop:dsh-native-presented-file-save', { session_id, artifact_id, filename }),
      readPresentedText: (session_id: string, artifact_id: string, filename?: string): Promise<{ text: string; filename: string }> =>
        ipcRenderer.invoke('desktop:dsh-native-presented-file-text', { session_id, artifact_id, filename }),
    },
    cuaPermissions: {
      status: (model_id?: string): Promise<CuaStatusSnapshot> =>
        ipcRenderer.invoke('desktop:cua-status', { model_id }),
      requestPermission: (permission: CuaPermissionKind, locale?: string, model_id?: string) =>
        ipcRenderer.invoke('desktop:cua-request-permission', { permission, locale, model_id }),
      openSettings: (permission: CuaPermissionKind, locale?: string, model_id?: string) =>
        ipcRenderer.invoke('desktop:cua-open-settings', { permission, locale, model_id }),
      revokeApp: (id: string, model_id?: string) =>
        ipcRenderer.invoke('desktop:cua-revoke-app', { id, model_id }),
      retryApp: (id: string, model_id?: string) =>
        ipcRenderer.invoke('desktop:cua-retry-app', { id, model_id }),
      relaunchApp: (): Promise<{ relaunching: boolean }> =>
        ipcRenderer.invoke('desktop:cua-relaunch-app'),
    },
  }
}
