import type { DshTurnCancelResult } from '../platform/types'
import type { ExternalTurnHandle } from './useChatRuntimeStore'
import { recoverDesktopTurn } from '../platform/nativeAutomationBridge'
import { t } from './i18n'

type StopState = {
  busy: boolean
  stopping: boolean
  cancelPending?: boolean
  approvals: unknown[]
  error: string
}

/** A turn/end may arrive before the host has finished stopping its child jobs. */
export async function stopDesktopTurn(
  state: StopState, turns: Map<string, ExternalTurnHandle>, id: string,
  cancel: (id: string, expected?: string) => Promise<DshTurnCancelResult>,
): Promise<DshTurnCancelResult | null> {
  const turn = turns.get(id)
  if (!turn || state.stopping) return null
  state.stopping = true
  state.error = ''
  try {
    const result = await cancel(id, turn.assistant.message_id)
    if (turns.get(id) !== turn) return null
    if (!result.accepted || result.jobs_pending || result.turn_pending) {
      state.cancelPending = result.jobs_pending || result.turn_pending
      state.error = t('app.cancelPending')
      return null
    }
    turns.delete(id)
    state.busy = false
    state.cancelPending = false
    state.approvals = []
    turn.finish(true)
    return result
  } catch {
    if (turns.get(id) === turn) state.error = t('app.cancelPending')
    return null
  } finally {
    if (!turns.has(id) || turns.get(id) === turn) state.stopping = false
  }
}

type LiveState = StopState & {
  session: { kernel_session_id: string; conversation_id: string } | null
  cursor: number
}

const checks = new WeakMap<ExternalTurnHandle, { cursor: number; due: number; polling: boolean }>()

/** Reuse the approval poll, probing only after sustained silence. Silence alone never ends a turn. */
export async function checkSilentTurn(
  state: LiveState, turns: Map<string, ExternalTurnHandle>, native: boolean, subscribed: Set<string>,
) {
  const session = state.session
  if (!session || !state.busy || state.stopping) return
  const id = session.kernel_session_id
  const turn = turns.get(id)
  const message = turn?.assistant.message_id
  if (!turn || !message) return
  const check = checks.get(turn) ?? { cursor: state.cursor, due: Date.now() + 30_000, polling: false }
  checks.set(turn, check)
  if (check.cursor !== state.cursor) {
    check.cursor = state.cursor
    check.due = Date.now() + 30_000
  }
  // The host owns cancellation. Observe its acknowledgement on the existing
  // approval tick even if a held turn/end advanced the local cursor.
  const pending = state.cancelPending
  if (check.polling || (!pending && check.due > Date.now())) return
  check.polling = true
  try {
    const finished = await recoverDesktopTurn(native, session.conversation_id, message, false)
    if (!finished || state.stopping || pending !== state.cancelPending || state.session !== session ||
        turns.get(id) !== turn || turn.assistant.message_id !== message) return
    state.cancelPending = false
    subscribed.delete(id)
    turns.delete(id)
    state.approvals = []
    state.busy = false
    state.error = ''
    turn.finish(true)
  } catch {
    // The owner may still be executing offline. Keep cancellation available.
  } finally {
    check.due = Date.now() + 30_000
    check.polling = false
  }
}
