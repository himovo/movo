import type { DshNativeEvent } from '../../shared/contracts'
import { DesktopDeviceMismatchError, type DesktopBindingClient } from './desktop_binding_client'
import { cancelTrackedTurn, isMissingDesktopSession, type ActiveProjection } from './desktop_turn_control'
import { DesktopTurnProjection } from './desktop_turn_projection'
import { NativeTurnProjection } from './native_turn_projection'
import type { DshRuntimeApiClient } from './runtime_api_client'

export type RecoveryRequest = { conversationId: string; messageId: string; stop: boolean }
type Options = {
  api: DshRuntimeApiClient
  bindings?: DesktopBindingClient
  native: boolean
  projections: Map<string, ActiveProjection>
  valid: (id: string) => boolean
  release: (id: string) => void
  subscribe: (runtime: string, id: string, after: number, turn: DesktopTurnProjection) => () => void
}

/** Never resume a session, rebind a profile or send a prompt to discover whether a turn survived. */
export async function recoverDesktopTurn(input: RecoveryRequest, options: Options): Promise<boolean | null> {
  const { api, bindings, projections } = options
  const { conversationId, messageId, stop } = input
  if (!bindings || !conversationId || !messageId || typeof stop !== 'boolean') return false
  const binding = await bindings.resolve(conversationId).catch(error => {
    if (error instanceof DesktopDeviceMismatchError) return null
    throw error
  })
  if (binding === null) return null
  if (binding.conversation_id !== conversationId || binding.active_message_id !== messageId ||
      binding.preset_id !== (options.native ? 'askai-desktop-native' : 'code')) return false
  const id = binding.kernel_session_id
  const runtime = binding.runtime_id
  let original = projections.get(id)
  const current = () => options.valid(id) && projections.get(id) === original
  if (!current() || (original && original.turn.messageId !== messageId)) return false
  const finish = () => {
    if (current()) {
      original?.stop()
      projections.delete(id)
      options.release(id)
    }
    return true
  }
  if (['failed', 'completed', 'cancelled'].includes(binding.active_status ?? '')) {
    await bindings.cancelTurn(id, 'already_terminal', messageId)
    return finish()
  }
  if (binding.active_status !== 'running') return false
  const turn = original?.turn ?? new DesktopTurnProjection(bindings, id, messageId)
  // The cancellation owner checks both job and turn state. An idle session
  // during that wait is not enough to settle or fail the projection.
  if (!stop && turn.held) return false
  if (turn.ended) {
    await turn.flush(true)
    return finish()
  }
  const base = '/v1/runtimes/' + encodeURIComponent(runtime) + '/sessions/' + encodeURIComponent(id)
  const after = binding.turn_after
  let cursor = Math.max(0, original?.cursor ?? 0, binding.event_cursor ?? 0, after ?? 0)
  let status: string
  try {
    const session = await api.request<{ sessionId: string; status: string; presetId: string }>(base)
    if (session.sessionId !== id || session.presetId !== binding.preset_id) return false
    status = session.status
  } catch (error) {
    // A transport failure is not evidence of a missing session.
    if (!current() || !isMissingDesktopSession(error, runtime, id)) throw error
    if (stop) await bindings.cancelTurn(id, 'user_cancelled', messageId)
    else {
      turn.held = false
      await turn.fail('Desktop session is no longer live', cursor + 1)
    }
    return finish()
  }
  if (!current()) return false
  if (!stop && original && !original.disconnected && status === 'running') return false
  if (after != null && !turn.held && !turn.ended) {
    const { events } = await api.request<{ events: DshNativeEvent[] }>(base + '/events?after=' + after)
    if (!current()) return false
    const end = events.findIndex(e => e.nativeType === 'turn/end')
    if (end >= 0 && !turn.held) {
      const projector = new NativeTurnProjection(id)
      for (const event of events.slice(0, end + 1)) {
        for (const projected of projector.accept(event)) turn.accept(projected)
      }
      // The cancellation owner checks both job and turn state. An idle session
  // during that wait is not enough to settle or fail the projection.
  if (!stop && turn.held) return false
  if (turn.ended) {
        await turn.flush(true)
        return finish()
      }
    }
    cursor = Math.max(cursor, events.at(-1)?.cursor ?? 0)
  }
  if (stop) {
    // Preserve the cancellation hold across probes even after a renderer reload.
    if (!original) {
      original = { turn, cursor, stop: () => {}, disconnected: true }
      projections.set(id, original)
    }
    const result = await cancelTrackedTurn(api, runtime, id, 'user_cancelled', current, turn, async () => {
      await turn.cancel('user_cancelled', Math.max(cursor, original?.cursor ?? 0) + 1)
      finish()
    })
    return result.accepted && !result.turn_pending && !result.jobs_pending
  }
  if (!turn.held && status === 'running' && after != null && (!original || original.disconnected) && current()) {
    original?.stop()
    const unsubscribe = options.subscribe(runtime, id, after, turn)
    projections.set(id, { stop: unsubscribe, turn, cursor })
  }
  return false
}
