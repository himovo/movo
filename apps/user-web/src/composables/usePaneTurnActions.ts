import type { KnowledgeReference } from '../api/knowledgeReferences'
import type { UserProfile } from '../api/auth'
import type { PendingRuntimeDocument } from './useChatRuntimeStore'
import type { useChatRuntimeStore } from './useChatRuntimeStore'
import type { useDshCodeRuntime } from './code/useDshCodeRuntime'
import type { useDshNativeSessionRuntime } from './desktop-native/useDshNativeSessionRuntime'
import { t } from './i18n'

type ChatRuntime = ReturnType<typeof useChatRuntimeStore>
type CodeRuntime = ReturnType<typeof useDshCodeRuntime>
type NativeRuntime = ReturnType<typeof useDshNativeSessionRuntime>

export type PaneSendPayload = {
  text: string
  images: File[]
  documents: PendingRuntimeDocument[]
  knowledgeQaEnabled: boolean
  knowledgeReferences?: KnowledgeReference[]
  selectedSkillId?: string
  modelId?: string
  onReasoningSession?: (id: string) => void; reasoningLevel?: string
  onRejected?: () => void
}

export function usePaneTurnActions(options: {
  chatRuntime: ChatRuntime
  codeRuntime: CodeRuntime
  nativeRuntime?: NativeRuntime
  canUseCode: () => boolean
  canUseNativeDesktop?: () => boolean
  syncDesktopIdentity?: (token: string, userId: string) => Promise<boolean>
  authToken: () => string
  userId: () => string | null
  mainId: () => string
  profile: () => UserProfile | null
  locale: () => 'en' | 'zh'
  timezone: () => string
}) {
  async function send(key: string, payload: PaneSendPayload): Promise<void> {
    const state = options.codeRuntime.stateFor(key)
    const pane = options.chatRuntime.panes.value.find(item => item.key === key)
    const native = options.nativeRuntime?.stateFor(key)
    const local = state.workspace || state.session || pane?.executionLocation === 'desktop'
    const newNative = native && options.canUseNativeDesktop?.() && !pane?.sessionId &&
      !payload.images.length && !payload.documents.length && !payload.knowledgeReferences?.length
    if (!local && !newNative) return dispatch(key, payload)
    if (state.preparation || state.preparingText !== undefined || state.busy || state.restoring || pane?.running) {
      payload.onRejected?.()
      return
    }
    const preparation = new AbortController()
    state.preparation = preparation
    state.preparingText = payload.text
    const reject = payload.onRejected
    let restored = false
    const restore = () => {
      if (!restored) {
        restored = true
        reject?.()
      }
    }
    preparation.signal.addEventListener('abort', restore, { once: true })
    try {
      await dispatch(key, { ...payload, onRejected: restore }, preparation.signal)
    } catch (error) {
      restore()
      throw error
    } finally {
      preparation.signal.removeEventListener('abort', restore)
      delete state.preparation
      delete state.preparingText
    }
  }

  async function dispatch(key: string, payload: PaneSendPayload, signal?: AbortSignal): Promise<void> {
    const codeState = options.codeRuntime.stateFor(key)
    const pane = options.chatRuntime.panes.value.find(item => item.key === key)
    if (pane?.sessionId && pane.executionLocation === 'desktop') {
      const project = Boolean(pane.codeProject || codeState.session || codeState.historyId)
      const runtime = project ? options.codeRuntime : options.nativeRuntime
      const state = runtime?.stateFor(key)
      const token = options.authToken()
      const sessionId = pane.sessionId
      if (!runtime || !state || pane.running || state.busy || state.restoring || state.approvals.length ||
          (project ? !options.canUseCode() : !options.canUseNativeDesktop?.()) ||
          (state.historyId !== sessionId && state.session?.conversation_id !== sessionId)) {
        payload.onRejected?.()
        return
      }
      if (payload.knowledgeReferences?.length || (!project && (payload.images.length || payload.documents.length))) {
        state.error = payload.knowledgeReferences?.length ? t('knowledgeMention.codeUnsupported') : t('app.codeAttachmentHint')
        payload.onRejected?.()
        return
      }
      const user = options.userId()
      if (!token || !user || (options.syncDesktopIdentity && !await options.syncDesktopIdentity(token, user)) ||
          signal?.aborted || token !== options.authToken() || pane.sessionId !== sessionId || state.restoring || state.busy) {
        payload.onRejected?.()
        return
      }
      const attached = await runtime.attach(key, sessionId, payload.modelId, true)
      if (signal?.aborted || !attached || attached.conversation_id !== sessionId || token !== options.authToken() ||
          !options.chatRuntime.panes.value.some(item => item.key === key && item.sessionId === sessionId) ||
          state.busy || state.approvals.length || (project ? !codeState.workspace || !options.canUseCode() : !options.canUseNativeDesktop?.())) {
        payload.onRejected?.()
        return
      }
      try {
        if (project) {
          const sent = await options.codeRuntime.send(key, payload.text, payload.modelId, payload.selectedSkillId,
            [...payload.images, ...payload.documents.map(item => item.file)], payload.reasoningLevel, payload.onReasoningSession)
          if (sent === false) payload.onRejected?.()
        } else {
          const sent = await options.nativeRuntime!.send(key, payload.text, payload.modelId, payload.selectedSkillId, signal, payload.reasoningLevel, payload.onReasoningSession)
          if (sent === false) payload.onRejected?.()
        }
      } catch {
        payload.onRejected?.()
      }
      return
    }
    if (options.canUseCode() && (codeState.workspace || codeState.session)) {
      if (payload.knowledgeReferences?.length) {
        codeState.error = t('knowledgeMention.codeUnsupported')
        payload.onRejected?.()
        return
      }
      const existingPane = options.chatRuntime.panes.value.find(pane => pane.key === key)
      let targetKey = key
      if (existingPane?.sessionId && !codeState.session) {
        const derived = options.chatRuntime.startLocalSession()
        options.codeRuntime.transferDraft(key, derived.key)
        targetKey = derived.key
      }
      try {
        const sent = await options.codeRuntime.send(targetKey, payload.text, payload.modelId, payload.selectedSkillId, [...payload.images, ...payload.documents.map(item => item.file)], payload.reasoningLevel, payload.onReasoningSession)
        if (sent === false) payload.onRejected?.()
      } catch {
        // The runtime owns the visible error; preserve the composer draft.
        payload.onRejected?.()
      }
      return
    }

    const existingPane = options.chatRuntime.panes.value.find(pane => pane.key === key)
    const nativeRuntime = options.nativeRuntime
    const nativeState = nativeRuntime?.stateFor(key)
    const serverBound = Boolean(existingPane?.sessionId && existingPane.executionLocation === 'server' && !nativeState?.session)
    const hasServerOnlyAttachments = Boolean(
      payload.images.length || payload.documents.length || payload.knowledgeReferences?.length,
    )
    if (nativeRuntime && options.canUseNativeDesktop?.() && !serverBound) {
      if (nativeState?.session && hasServerOnlyAttachments) {
        nativeState.error = payload.knowledgeReferences?.length
          ? t('knowledgeMention.codeUnsupported')
          : t('app.codeAttachmentHint')
        payload.onRejected?.()
        return
      }
      if (!hasServerOnlyAttachments) {
        const token = options.authToken()
        const userId = options.userId()
        if (token && userId && options.syncDesktopIdentity) {
          await options.syncDesktopIdentity(token, userId)
        }
        try {
          if (signal?.aborted) return
          const sent = await nativeRuntime.send(key, payload.text, payload.modelId, payload.selectedSkillId, signal, payload.reasoningLevel, payload.onReasoningSession)
          if (sent === false) payload.onRejected?.()
        } catch {
          payload.onRejected?.()
        }
        return
      }
    }

    const profile = options.profile()
    options.chatRuntime.sendMessage(key, {
      ...payload,
      authToken: options.authToken() || null,
      userId: options.userId(),
      mainId: options.mainId(),
      viewerAuthor: profile
        ? {
            user_id: String(profile.userId ?? options.userId() ?? ''),
            display_name: profile.name || profile.username || null,
            avatar_url: profile.avatar || null,
          }
        : null,
      locale: options.locale(),
      timezone: options.timezone(),
    })
  }

  function stop(key: string): void {
    const codeState = options.codeRuntime.stateFor(key)
    const nativeState = options.nativeRuntime?.stateFor(key)
    const pane = options.chatRuntime.panes.value.find(item => item.key === key)
    if (pane?.resumedRun) {
      void options.chatRuntime.stopGeneration(key)
      return
    }
    if (codeState.preparation && !pane?.running) {
      delete codeState.preparingText
      codeState.preparation.abort()
      return
    }
    if (codeState.session) void options.codeRuntime.stop(key).catch(() => undefined)
    else if (nativeState?.session && options.nativeRuntime) void options.nativeRuntime.stop(key).catch(() => undefined)
    else options.chatRuntime.stopGeneration(key)
  }

  return { send, stop }
}
