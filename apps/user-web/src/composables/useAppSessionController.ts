import { recoverDesktopTurn } from '../platform/nativeAutomationBridge'
import { restoreTaskChanges } from './code/taskChangeHistory'
import { codeHistory, historyPreset } from '../platform'
import { watch, type Ref } from 'vue'
import type { SessionSummary } from '../api/sessions'
import type { SessionLiveAccessRevokedReason } from './useSessionLiveStream'
import type { useChatRuntimeStore } from './useChatRuntimeStore'
import type { useDshCodeRuntime } from './code/useDshCodeRuntime'
import type { useDshNativeSessionRuntime } from './desktop-native/useDshNativeSessionRuntime'
import { t } from './i18n'

type ChatRuntime = ReturnType<typeof useChatRuntimeStore>
type CodeRuntime = ReturnType<typeof useDshCodeRuntime>
type NativeRuntime = ReturnType<typeof useDshNativeSessionRuntime>

export function useAppSessionController(options: {
  chatRuntime: ChatRuntime
  codeRuntime: CodeRuntime
  nativeRuntime?: NativeRuntime
  sharedSessions: Ref<SessionSummary[]>
  canUseCode: () => boolean
  canUseNativeDesktop?: () => boolean
  canRestoreWorkspace?: (workspaceId: string) => boolean
  projectFolder?: (id: string) => import('../platform/types').DshWorkspace | undefined
  authToken: () => string
  userId: () => string | null
  mainId: () => string
  syncDesktopIdentity: (token: string, userId: string) => Promise<boolean>
  navigateToChat: () => void
  closeSessionSearch: () => void
  refreshSessionSummaries: () => Promise<unknown>
  refreshSharedSummaries: () => Promise<unknown>
  loadSessions: () => Promise<unknown>
  loadSharedSessions: () => Promise<unknown>
  showRefreshError: (message: string) => void
  showAccessLostNotice: (message: string) => void
}) {
  const { chatRuntime, codeRuntime, sharedSessions } = options

  function startLocalSession(settings: { shouldNavigate?: boolean; inheritCurrentProject?: boolean } = {}): string {
    const sourceKey = settings.inheritCurrentProject ? chatRuntime.activeChatKey.value : ''
    const pane = chatRuntime.startLocalSession()
    if (options.canUseCode() && sourceKey) codeRuntime.inheritDraftProject(sourceKey, pane.key)
    if (settings.shouldNavigate !== false) options.navigateToChat()
    options.closeSessionSearch()
    return pane.key
  }

  async function selectSession(sessionId: string): Promise<void> {
    const userId = options.userId()
    if (!userId) return
    if (chatRuntime.currentSessionId.value === sessionId) {
      chatRuntime.cancelSelection()
      options.navigateToChat()
      return
    }
    const pane = await chatRuntime.selectSession(sessionId, userId, options.mainId(), options.authToken() || null)
    if (!pane || pane.key !== chatRuntime.activeChatKey.value) return
    if (sharedSessions.value.some(session => session.id === sessionId && session.shared_unread)) {
      sharedSessions.value = sharedSessions.value.map(session => (
        session.id === sessionId ? { ...session, shared_unread: false } : session
      ))
    }
    options.navigateToChat()
    if (pane.executionLocation === 'desktop') {
      const token = options.authToken()
      const code = Boolean(pane.codeProject)
      const runtime = code ? codeRuntime : options.nativeRuntime
      if (runtime && (code ? options.canUseCode() : options.canUseNativeDesktop?.())) {
        const state = runtime.stateFor(pane.key)
        if (!state.session && !state.checkingHistory) {
          state.checkingHistory = true
          try {
            const ready = token && await options.syncDesktopIdentity(token, userId)
            if (!ready || token !== options.authToken() || pane.sessionId !== sessionId) return
            if (pane.resumedRun && pane.running && !pane.accessLost) {
              void recoverDesktopTurn(!code, sessionId, pane.resumedRun.messageId, false).catch(() => false)
            }
            const read = code && codeHistory(sessionId, pane.messages.flatMap(row =>
              row.role === 'assistant' && row.message_id ? [row.message_id] : []))
            const history = read ? await read.catch(() => null) : null
            const preset = read ? (history ? 'code' : null) : await historyPreset(sessionId).catch(() => null)
            if (token !== options.authToken() || pane.sessionId !== sessionId) return
            state.historyId = preset === (code ? 'code' : 'askai-desktop-native') ? sessionId : undefined
            if (state.historyId && pane.codeProject) {
              const local = codeRuntime.stateFor(pane.key)
              const current = chatRuntime.panes.value.find(item => item.key === pane.key && item.sessionId === sessionId)
              if (current && history && options.canUseCode() && !current.accessLost) {
                restoreTaskChanges(current.messages, history.sessionId, history.changes)
              }
              local.workspace = options.projectFolder?.(pane.codeProject.workspace_id) ?? null
              local.worktree = pane.codeProject.worktree
              local.sourceRef = pane.codeProject.git_branch ? 'refs/heads/' + pane.codeProject.git_branch : 'HEAD'
            }
          } finally {
            state.checkingHistory = false
          }
        }
      }
    }
    options.closeSessionSearch()
  }

  async function refreshOpenSession(sessionId: string): Promise<void> {
    const userId = options.userId()
    if (!userId) return
    try {
      await chatRuntime.refreshSession(sessionId, userId, options.mainId(), options.authToken() || null)
      await Promise.all([options.refreshSessionSummaries(), options.refreshSharedSummaries()])
    } catch {
      options.showRefreshError(t('session.run.refresh_failed'))
    }
  }

  function handleSessionLeft(sessionId: string): void {
    chatRuntime.removeSession(sessionId)
    void options.loadSessions().catch(() => {})
    void options.loadSharedSessions().catch(() => {})
  }

  function accessLostNoticeMessage(reason: SessionLiveAccessRevokedReason | null): string {
    const generic = t('app.accessRevoked')
    switch (reason) {
      case 'participant_left':
        return t('session.share.left')
      case 'participant_removed':
      case null:
        return generic
      default: {
        const exhaustive: never = reason
        void exhaustive
        return generic
      }
    }
  }

  function handlePaneAccessLost(paneKey: string): void {
    const pane = chatRuntime.panes.value.find(item => item.key === paneKey)
    if (!pane?.sessionId) return
    const { sessionId, accessLostReason } = pane
    chatRuntime.removeSession(sessionId)
    sharedSessions.value = sharedSessions.value.filter(session => session.id !== sessionId)
    options.showAccessLostNotice(accessLostNoticeMessage(accessLostReason))
  }

  const accessLostHandledPanes = new Set<string>()
  watch(
    () => chatRuntime.panes.value.filter(pane => pane.accessLost).map(pane => pane.key),
    lostPaneKeys => {
      const livePaneKeys = new Set(chatRuntime.panes.value.map(pane => pane.key))
      for (const handledKey of accessLostHandledPanes) {
        if (!livePaneKeys.has(handledKey)) accessLostHandledPanes.delete(handledKey)
      }
      for (const paneKey of lostPaneKeys) {
        if (accessLostHandledPanes.has(paneKey)) continue
        accessLostHandledPanes.add(paneKey)
        handlePaneAccessLost(paneKey)
      }
    },
  )

  return { startLocalSession, selectSession, refreshOpenSession, handleSessionLeft }
}
