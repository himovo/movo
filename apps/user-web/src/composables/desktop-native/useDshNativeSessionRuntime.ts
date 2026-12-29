import { checkSilentTurn, stopDesktopTurn } from '../desktopTurnStop'
import { desktopSkillError } from '../../locales/skillSelectionErrors'
import { getLocale } from '../i18n'
import { codeRuntimeErrorMessage } from '../code/codeRuntimeErrors'
import { onScopeDispose, reactive } from 'vue'
import {
  hasNativeDesktopAutomation,
  nativeDshSession,
  type DshNativeSession,
} from '../../platform'
import type {
  CodePermissionMode,
  DshExecutionEvent,
  DshPendingApproval,
} from '../../platform/types'
import type { ExternalTurnHandle } from '../useChatRuntimeStore'
import { createClientUuid } from '../../utils/clientUuid'

export interface NativeSessionPaneState {
  draftId: string
  session: DshNativeSession | null
  permissionMode: CodePermissionMode
  busy: boolean
  historyId?: string
  checkingHistory?: boolean
  restoring: boolean
  stopping: boolean
  cancelPending?: boolean
  error: string
  cursor: number
  events: DshExecutionEvent[]
  approvals: DshPendingApproval[]
  approvalBusy: Record<string, boolean>
}

interface ChatRuntimeBoundary {
  beginExternalTurn(key: string, text: string, sessionId: string): ExternalTurnHandle
}

function createDraftState(): NativeSessionPaneState {
  return reactive({
    draftId: createClientUuid(),
    session: null,
    permissionMode: 'ask',
    busy: false,
    restoring: false,
    stopping: false,
    error: '',
    cursor: -1,
    events: [],
    approvals: [],
    approvalBusy: {},
  })
}

function isTerminal(event: DshExecutionEvent): boolean {
  return event.type === 'run.completed' || event.type === 'run.failed' || event.type === 'run.cancelled'
}

export function useDshNativeSessionRuntime(
  chat: ChatRuntimeBoundary,
) {
  const panes = reactive(new Map<string, NativeSessionPaneState>())
  const turns = new Map<string, ExternalTurnHandle>()
  const subscribed = new Set<string>()

  const disposeListener = hasNativeDesktopAutomation()
    ? nativeDshSession.onEvent((sessionId, event) => {
        const pair = [...panes.entries()].find(([, item]) => item.session?.kernel_session_id === sessionId)
        if (!pair) return
        const [, entry] = pair
        if (event.stream_seq <= entry.cursor) return
        entry.cursor = event.stream_seq
        entry.events.push(event)
        if (entry.events.length > 10_000) entry.events.splice(0, entry.events.length - 10_000)

        turns.get(sessionId)?.apply(event)
        if (event.item_kind === 'approval') void refreshApprovals(entry)

        if (isTerminal(event) && !entry.stopping && !entry.cancelPending) {
          const turn = turns.get(sessionId)
          turns.delete(sessionId)
          entry.busy = false
          entry.stopping = false
          entry.approvals = []
          turn?.finish()
        }
      })
    : () => {}

  const approvalPoll = hasNativeDesktopAutomation()
    ? setInterval(() => {
        for (const state of panes.values()) {
          if (state.busy && state.session) {
            void refreshApprovals(state)
            void checkSilentTurn(state, turns, true, subscribed)
          }
        }
      }, 2_000)
    : null

  onScopeDispose(() => {
    disposeListener()
    if (approvalPoll) clearInterval(approvalPoll)
    for (const id of subscribed) void nativeDshSession.unsubscribe(id)
    subscribed.clear()
  })

  function stateFor(key: string): NativeSessionPaneState {
    let state = panes.get(key)
    if (!state) {
      state = createDraftState()
      panes.set(key, state)
    }
    return state
  }

  async function ensureSubscribed(state: NativeSessionPaneState): Promise<void> {
    const id = state.session?.kernel_session_id
    if (!id || subscribed.has(id)) return
    await nativeDshSession.subscribe(id, state.cursor)
    subscribed.add(id)
  }

  async function refreshApprovals(state: NativeSessionPaneState): Promise<void> {
    const id = state.session?.kernel_session_id
    if (!id) return
    try {
      state.approvals = await nativeDshSession.approvals(id)
    } catch {
      state.approvals = []
    }
  }

  async function attach(key: string, conversationId: string, model?: string, prepare = false): Promise<DshNativeSession | null> {
    if (!hasNativeDesktopAutomation()) return null
    const state = stateFor(key)
    state.restoring = true
    state.error = ''
    try {
      const attached = await nativeDshSession.attach(conversationId, model, prepare)
      if (!attached) return null
      const previous = state.session?.kernel_session_id
      if (previous && (previous !== attached.kernel_session_id || state.session?.runtime_id !== attached.runtime_id)) {
        subscribed.delete(previous)
        await nativeDshSession.unsubscribe(previous).catch(() => {})
        state.cursor = -1
        state.events = []
        state.approvals = []
      }
      state.session = attached
      state.historyId = conversationId
      await ensureSubscribed(state)
      await refreshApprovals(state)
      return attached
    } catch (error) {
      state.error = codeRuntimeErrorMessage(error, getLocale())
      return null
    } finally {
      state.restoring = false
    }
  }

  async function send(
    key: string,
    text: string,
    modelId?: string,
    selectedSkillId?: string,
    signal?: AbortSignal,
    reasoningLevel?: string,
    onCreated?: (id: string) => void,
  ): Promise<void | false> {
    const state = stateFor(key)
    if (state.busy) throw new Error('Desktop task is already running')
    state.busy = true
    state.error = ''
    let turn: ExternalTurnHandle | null = null
    try {
      if (!state.session) {
        const title = text.trim().slice(0, 60) || 'Desktop task'
        state.session = await nativeDshSession.create(state.draftId, title, modelId, state.permissionMode)
      }
      await ensureSubscribed(state)
      if (signal?.aborted) { state.busy = false; return }
      onCreated?.(state.session.conversation_id)
      turn = chat.beginExternalTurn(key, text, state.session.conversation_id)
      turns.set(state.session.kernel_session_id, turn)
      const sent = await nativeDshSession.send(
        state.session.kernel_session_id,
        text,
        state.permissionMode,
        selectedSkillId,
        reasoningLevel,
      )
      if (sent.accepted === false) {
        if (!sent.messageId) turn.discardPending()
        else { turn.bindMessageId(sent.messageId); turn.finish() }
        turns.delete(state.session.kernel_session_id)
        state.busy = false
        return false
      }
      turn.bindMessageId(sent.messageId)
      if (state.busy) void refreshApprovals(state)
    } catch (error) {
      const skillError = desktopSkillError(error, getLocale())
      state.error = skillError || (error instanceof Error ? error.message : String(error))
      state.busy = false
      if (state.session) turns.delete(state.session.kernel_session_id)
      if (skillError) turn?.discardPending()
      else turn?.finish()
      throw error
    }
  }

  async function stop(key: string): Promise<void> {
    const state = stateFor(key)
    if (state.session) await stopDesktopTurn(state, turns, state.session.kernel_session_id, nativeDshSession.cancel)
  }

  async function decideApproval(
    key: string,
    approvalId: string,
    decision: 'approved' | 'rejected',
    scope: 'once' | 'session',
  ): Promise<void> {
    const state = stateFor(key)
    if (!state.session) return
    state.approvalBusy[approvalId] = true
    try {
      await nativeDshSession.decideApproval(state.session.kernel_session_id, approvalId, decision, scope)
      await refreshApprovals(state)
    } finally {
      delete state.approvalBusy[approvalId]
    }
  }

  function setPermissionMode(key: string, mode: CodePermissionMode): void {
    const state = stateFor(key)
    if (state.busy) return
    state.permissionMode = mode
  }

  function needsAssistance(conversationId: string): boolean {
    return [...panes.values()].some(
      state => state.session?.conversation_id === conversationId && state.approvals.length > 0,
    )
  }

  function resetAll(): void {
    for (const id of subscribed) void nativeDshSession.unsubscribe(id)
    subscribed.clear()
    turns.clear()
    panes.clear()
  }

  return { stateFor, attach, send, stop, decideApproval, setPermissionMode, needsAssistance, resetAll }
}
