import type { DesktopTurnProjection } from './desktop_turn_projection'

export interface RecoverableSession {
  runtimeId: string
  profileVersion: string
  modelId?: string
  workspaceId: string
  conversationId?: string
}

export interface RecoverableProjection {
  disconnected?: boolean
  stop: () => void
  turn: DesktopTurnProjection
  cursor: number
}

interface NativeSessionIdentity {
  sessionId: string
  workspaceId: string
  presetId: string
}

interface RecoveryOptions {
  sessions: Map<string, RecoverableSession>
  projections: Map<string, RecoverableProjection>
  restartRuntime(): Promise<unknown>
  resolveRuntime(modelId?: string, profileVersion?: string): Promise<{ runtimeId: string }>
  resume(runtimeId: string, sessionId: string): Promise<NativeSessionIdentity>
  rebind?(conversationId: string, runtimeId: string, profileVersion: string): Promise<void>
  finishCancelled?(sessionId: string): Promise<void>
}

/** Hard recovery for a DSH turn that ignored cooperative cancellation. */
export async function recoverStuckDesktopTurns(options: RecoveryOptions): Promise<void> {
  for (const [sessionId, projection] of [...options.projections.entries()]) {
    projection.stop()
    try {
      await projection.turn.cancel('runtime_recovered_after_stuck_cancel', projection.cursor + 1)
    } catch (error) {
      console.error('[desktop] failed to persist forced Code cancellation', { sessionId, error })
    }
    options.projections.delete(sessionId)
  }

  await options.restartRuntime()
  for (const [sessionId, bound] of options.sessions) {
    const runtime = await options.resolveRuntime(bound.modelId, bound.profileVersion)
    const native = await options.resume(runtime.runtimeId, sessionId)
    if (native.sessionId !== sessionId || native.workspaceId !== bound.workspaceId || native.presetId !== 'code') {
      throw new Error('recovered Code Session identity does not match DSH')
    }
    bound.runtimeId = runtime.runtimeId
    if (bound.conversationId) {
      await options.rebind?.(bound.conversationId, runtime.runtimeId, bound.profileVersion)
    }
    await options.finishCancelled?.(sessionId)
  }
}
