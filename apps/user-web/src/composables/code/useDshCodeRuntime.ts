import { desktopSkillError } from '../../locales/skillSelectionErrors'
import { relativePath } from '../../components/chat/attachments/files'
import { withCodeHistoryReference } from './historyContinuation'
import { computed, onBeforeUnmount, reactive } from 'vue'
import {
  capabilities,
  attachDshCodeConversation,
  cancelDshCodeTurn,
  createDshCodeSession,
  decideDshCodeApproval,
  getLatestDshTaskChanges,
  listDshCodeApprovals,
  listDshWorkspaces,
  onDshCodeEvent,
  sendDshCodeTurn,
  subscribeDshCodeEvents,
  unsubscribeDshCodeEvents,
} from '../../platform'
import type { CodePermissionMode, DshCodeSession, DshExecutionEvent, DshPendingApproval, DshWorkspace } from '../../platform/types'
import type { ExternalTurnHandle } from '../useChatRuntimeStore'
import { getLocale } from '../i18n'
import { codeRuntimeErrorMessage } from './codeRuntimeErrors'
import { inheritedDraftProjectContext } from './draftProjectContext'
import { createClientUuid } from '../../utils/clientUuid'

export type CodePaneState = {
  historyReference: string
  draftId: string
  workspace: DshWorkspace | null
  session: DshCodeSession | null
  worktree: boolean
  sourceRef: string
  permissionMode: CodePermissionMode
  preparingText?: string
  preparation?: AbortController
  busy: boolean
  historyId?: string
  checkingHistory?: boolean
  restoring: boolean
  stopping: boolean
  error: string
  cursor: number
  events: DshExecutionEvent[]
  approvals: DshPendingApproval[]
  approvalBusy: Record<string, boolean>
}

type ChatRuntimeBoundary = {
  beginExternalTurn(key: string, text: string, sessionId: string, project: DshCodeSession, files?: File[]): ExternalTurnHandle
}

function draftState(): CodePaneState {
  return reactive({
    historyReference: '', draftId: createClientUuid(), workspace: null, session: null, worktree: false, sourceRef: '', permissionMode: 'ask',
    busy: false, restoring: false, stopping: false, error: '', cursor: -1, events: [], approvals: [], approvalBusy: {},
  })
}

function terminal(event: DshExecutionEvent): boolean {
  return event.type === 'run.completed' || event.type === 'run.failed' || event.type === 'run.cancelled'
}

/** Owns desktop-only Code task state while delegating all execution to DSH. */
export function useDshCodeRuntime(chat: ChatRuntimeBoundary) {
  const panes = reactive(new Map<string, CodePaneState>())
  const turns = new Map<string, ExternalTurnHandle>()
  const subscribed = new Set<string>()
  const approvalRefreshes = new Map<string, Promise<void>>()

  const eventDispose = capabilities.codeExecution
    ? onDshCodeEvent((sessionId, event) => {
        const entry = [...panes.values()].find(item => item.session?.kernel_session_id === sessionId)
        if (!entry || event.stream_seq <= entry.cursor) return
        entry.cursor = event.stream_seq
        entry.events.push(event)
        if (entry.events.length > 10_000) entry.events.splice(0, entry.events.length - 10_000)
        turns.get(sessionId)?.apply(event)
        if (event.item_kind === 'approval') {
          void refreshApprovals(entry)
        }
        if (terminal(event)) {
          const turn = turns.get(sessionId)
          turns.delete(sessionId)
          entry.busy = false
          entry.stopping = false
          entry.approvals = []
          void refreshApprovals(entry)
          turn?.finish()
          if (turn) void getLatestDshTaskChanges(sessionId).then(changes => {
            if (changes?.files.length) turn.setCodeChanges(changes)
          }).catch(error => { console.warn('[code] failed to summarize task changes', error) })
        }
      })
    : () => {}

  function stateFor(key: string): CodePaneState {
    let state = panes.get(key)
    if (!state) {
      state = draftState()
      panes.set(key, state)
    }
    return state
  }

  function beginRestore(key: string): void { stateFor(key).restoring = true }
  function finishRestore(key: string): void { stateFor(key).restoring = false }

  async function attach(key: string, conversationId: string, model?: string, prepare = false) {
    if (!capabilities.codeExecution) return null
    const state = stateFor(key)
    state.restoring = true
    state.error = ''
    try {
      const session = await attachDshCodeConversation(conversationId, model, prepare)
      if (!session) return null
      const previous = state.session?.kernel_session_id
      if (previous && (previous !== session.kernel_session_id || state.session?.runtime_id !== session.runtime_id)) {
        subscribed.delete(previous)
        await unsubscribeDshCodeEvents(previous).catch(() => {})
        state.cursor = -1
        state.events = []
        state.approvals = []
      }
      state.session = session
      state.historyId = conversationId
      state.worktree = session.worktree
      state.sourceRef = session.source_ref || (session.git_branch ? `refs/heads/${session.git_branch}` : 'HEAD')
      const workspaces = await listDshWorkspaces(session.model_instance_id)
      // A worktree Workspace is an internal execution detail. The UI always
      // presents the source project the user selected.
      state.workspace = workspaces.find(item => item.workspace_id === session.source_workspace_id) || null
      await ensureSubscribed(state)
      await refreshApprovals(state)
      return session
    } catch (error) {
      state.error = codeRuntimeErrorMessage(error, getLocale())
      return null
    } finally {
      state.restoring = false
    }
  }

  function clear(key: string) {
    const state = stateFor(key)
    if (state.session) throw new Error('a started Code task cannot clear its Workspace')
    state.workspace = null
    state.sourceRef = ''
    state.error = ''
  }

  function setWorktree(key: string, enabled: boolean) {
    const state = stateFor(key)
    if (state.session) throw new Error('a started Code task cannot change isolation')
    state.worktree = enabled
  }

  function setSourceRef(key: string, sourceRef: string) {
    const state = stateFor(key)
    if (state.session) throw new Error('a started Code task cannot change its starting branch')
    state.sourceRef = sourceRef || 'HEAD'
  }

  function setPermissionMode(key: string, mode: CodePermissionMode) {
    if (!['ask', 'auto', 'full', 'custom'].includes(mode)) throw new Error('Unsupported Code permission mode')
    const state = stateFor(key)
    if (state.busy) throw new Error('Cannot change Code permissions during an active turn')
    state.permissionMode = mode
  }

  function setWorkspaceBranch(key: string, branch: string) {
    const state = stateFor(key)
    if (!state.workspace) return
    state.workspace = { ...state.workspace, git_branch: branch || undefined }
    state.sourceRef = branch ? `refs/heads/${branch}` : 'HEAD'
  }

  function setDraftProject(key: string, workspace: DshWorkspace, worktree: boolean) {
    const state = stateFor(key)
    if (state.session) throw new Error('a started Code task cannot switch Workspace')
    state.workspace = workspace
    state.worktree = worktree
    state.sourceRef = workspace.git_branch ? `refs/heads/${workspace.git_branch}` : 'HEAD'
  }

  function inheritDraftProject(fromKey: string, toKey: string): boolean {
    const target = stateFor(toKey)
    if (target.session) throw new Error('a started Code task cannot inherit a Workspace')
    const inherited = inheritedDraftProjectContext(stateFor(fromKey))
    if (!inherited) return false
    target.workspace = inherited.workspace
    target.worktree = inherited.worktree
    target.sourceRef = inherited.sourceRef
    target.permissionMode = stateFor(fromKey).permissionMode
    return true
  }

  function transferDraft(fromKey: string, toKey: string) {
    const source = stateFor(fromKey)
    if (source.session) throw new Error('a started Code task cannot be transferred')
    const target = stateFor(toKey)
    target.historyReference = source.historyReference
    source.historyReference = ''
    target.workspace = source.workspace
    target.worktree = source.worktree
    target.sourceRef = source.sourceRef
    target.permissionMode = source.permissionMode
    source.workspace = null
    source.sourceRef = ''
    source.error = ''
    return target
  }

  async function ensureSubscribed(state: CodePaneState) {
    const sessionId = state.session?.kernel_session_id
    if (!sessionId || subscribed.has(sessionId)) return
    await subscribeDshCodeEvents(sessionId, state.cursor)
    subscribed.add(sessionId)
  }

  async function refreshApprovals(state: CodePaneState) {
    const sessionId = state.session?.kernel_session_id
    if (!sessionId) return
    const ongoing = approvalRefreshes.get(sessionId)
    if (ongoing) return ongoing
    const refresh = (async () => {
      try {
        const fetched = await listDshCodeApprovals(sessionId)
        state.approvals = fetched
      }
      catch (error) { state.error = codeRuntimeErrorMessage(error, getLocale()) }
    })()
    approvalRefreshes.set(sessionId, refresh)
    try { await refresh } finally { approvalRefreshes.delete(sessionId) }
  }

  // The native approval event can arrive before the runtime registers its
  // pending request. Reconcile while a turn is running instead of relying on
  // that single event to populate the approval controls.
  const approvalPoll = capabilities.codeExecution ? setInterval(() => {
    for (const state of panes.values()) {
      if (state.busy && state.session) void refreshApprovals(state)
    }
  }, 2_000) : null

  async function send(key: string, text: string, modelId?: string, selectedSkillId?: string, files: File[] = [], reasoningLevel?: string, onCreated?: (id: string) => void) {
    const state = stateFor(key)
    const workspace = state.workspace
    if (!workspace) return false
    if (!capabilities.codeExecution) throw new Error('local Code execution is unavailable')
    if (state.busy) throw new Error('Code task is already running')
    state.busy = true
    state.error = ''
    try {
      if (files.length > 20 || files.reduce((total, file) => total + file.size, 0) > 50 * 1024 * 1024) {
        throw new Error('Task attachment limits exceeded')
      }
      const attachments = await Promise.all(files.map(async file => ({
        name: relativePath(file) || file.name, mediaType: file.type, data: new Uint8Array(await file.arrayBuffer()),
      })))
      if (state.preparation?.signal.aborted) return false
      if (!state.session) {
        state.session = await createDshCodeSession(
          workspace.workspace_id, state.draftId, text.trim().slice(0, 120) || 'Code task', modelId, state.worktree,
          state.sourceRef || 'HEAD',
          state.permissionMode,
        )
      }
      const sessionId = state.session.kernel_session_id
      const conversationId = state.session.conversation_id
      if (!conversationId) throw new Error('desktop Code Session was not committed to MOVO history')
      await ensureSubscribed(state)
      if (state.preparation?.signal.aborted) return false
      onCreated?.(conversationId)
      const turn = chat.beginExternalTurn(key, text, conversationId, state.session, files)
      turns.set(sessionId, turn)
      delete state.preparingText
      const sent = await sendDshCodeTurn(sessionId, withCodeHistoryReference(text, state.historyReference), state.permissionMode, selectedSkillId, attachments, reasoningLevel)
      if (!sent.accepted) {
        if (!sent.messageId) turn.discardPending()
        else { turn.bindMessageId(sent.messageId); turn.finish() }
        turns.delete(sessionId)
        state.busy = false
        return false
      }
      state.historyReference = ''
      turns.get(sessionId)?.bindMessageId(sent.messageId)
      await refreshApprovals(state)
      return true
    } catch (error) {
      const skillError = desktopSkillError(error, getLocale())
      state.error = skillError || codeRuntimeErrorMessage(error, getLocale())
      const pending = turns.get(state.session?.kernel_session_id || '')
      if (skillError) pending?.discardPending()
      else pending?.finish()
      turns.delete(state.session?.kernel_session_id || '')
      state.busy = false
      state.approvals = []
      throw error
    } finally {
      if (state.preparation?.signal.aborted) state.busy = false
    }
  }

  async function stop(key: string) {
    const state = stateFor(key)
    const sessionId = state.session?.kernel_session_id
    if (!sessionId || state.stopping) return false
    state.stopping = true
    state.error = ''
    try {
      const result = await cancelDshCodeTurn(sessionId)
      if (!result.accepted || result.turn_pending || result.jobs_pending) {
        throw new Error('DSH Runtime did not confirm that the turn stopped')
      }
      turns.get(sessionId)?.finish()
      turns.delete(sessionId)
      state.busy = false
      state.approvals = []
      if (result.runtime_recovered) {
        for (const id of subscribed) await unsubscribeDshCodeEvents(id)
        subscribed.clear()
        for (const entry of panes.values()) {
          const id = entry.session?.kernel_session_id
          if (!id) continue
          turns.get(id)?.finish()
          turns.delete(id)
          entry.busy = false
          entry.stopping = false
          entry.approvals = []
          await ensureSubscribed(entry)
        }
      }
      return true
    } catch (error) {
      state.error = codeRuntimeErrorMessage(error, getLocale())
      throw error
    } finally {
      state.stopping = false
    }
  }

  async function decide(
    key: string, approvalId: string, decision: 'approved' | 'rejected', scope: 'once' | 'session',
  ) {
    const state = stateFor(key)
    const sessionId = state.session?.kernel_session_id
    if (!sessionId) throw new Error('Code Session is unavailable')
    state.approvalBusy[approvalId] = true
    state.error = ''
    try {
      await decideDshCodeApproval(sessionId, approvalId, decision, scope)
      state.approvals = state.approvals.filter(item => item.approval_id !== approvalId)
      await refreshApprovals(state)
    } catch (error) {
      state.error = codeRuntimeErrorMessage(error, getLocale())
      await refreshApprovals(state)
      throw error
    } finally { delete state.approvalBusy[approvalId] }
  }

  function needsAssistance(sessionId: string) {
    return [...panes.values()].some(state => state.session?.conversation_id === sessionId && state.approvals.length > 0)
  }

  const activeSessions = computed(() => [...panes.values()].filter(state => state.session))

  function reset() {
    for (const sessionId of subscribed) void unsubscribeDshCodeEvents(sessionId)
    subscribed.clear()
    turns.clear()
    approvalRefreshes.clear()
    panes.clear()
  }

  onBeforeUnmount(() => {
    eventDispose()
    if (approvalPoll) clearInterval(approvalPoll)
    for (const sessionId of subscribed) void unsubscribeDshCodeEvents(sessionId)
  })

  return { stateFor, beginRestore, finishRestore, attach, clear, setWorktree, setSourceRef, setPermissionMode, setWorkspaceBranch, setDraftProject, inheritDraftProject, transferDraft, send, stop, decide, needsAssistance, activeSessions, reset }
}
