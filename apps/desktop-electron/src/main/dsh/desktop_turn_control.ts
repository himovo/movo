import { setTimeout as wait } from 'node:timers/promises'
import type { DshTurnCancelResult } from '../../shared/contracts'
import type { DesktopTurnProjection } from './desktop_turn_projection'
import type { DshRuntimeApiClient } from './runtime_api_client'

export interface ActiveProjection {
  stop: () => void
  turn: DesktopTurnProjection
  cursor: number
  disconnected?: boolean
}

export const settled = (): DshTurnCancelResult => ({
  accepted: true, jobs_pending: false, turn_pending: false, runtime_recovered: false,
})

export function isMissingDesktopSession(error: unknown, runtimeId: string, sessionId: string): boolean {
  return error instanceof Error &&
    (error.message === 'runtime not found: ' + runtimeId || error.message === 'session is not live: ' + sessionId)
}

export async function cancelLocalTurn(
  api: DshRuntimeApiClient, runtimeId: string, sessionId: string, cause: string,
  current: () => boolean, turn?: DesktopTurnProjection, retryDelay = 500,
): Promise<DshTurnCancelResult> {
  const path = '/v1/runtimes/' + runtimeId + '/sessions/' + encodeURIComponent(sessionId) + '/cancel'
  const wasHeld = turn?.held
  turn?.holdTerminal()
  for (let attempt = 0; ; attempt++) {
    if (!current()) throw new Error('Desktop turn changed before cancellation')
    const result = await api.request<{ accepted: boolean; jobsPending: boolean; turnPending: boolean }>(
      path, { method: 'POST', body: { cause }, timeoutMs: 6500 },
    ).catch(error => {
      // The original host may disappear between a successful probe and /cancel.
      if (turn && current() && isMissingDesktopSession(error, runtimeId, sessionId)) {
        return { accepted: true, turnPending: false, jobsPending: false }
      }
      if (wasHeld || attempt > 0) return { accepted: false, turnPending: true, jobsPending: true }
      turn?.releaseTerminal()
      throw error
    })
    if (!result.accepted && !wasHeld && attempt === 0) turn?.releaseTerminal()
    const outcome = { ...settled(), accepted: result.accepted === true,
      jobs_pending: result.jobsPending !== false, turn_pending: result.turnPending !== false }
    if (!outcome.accepted || (!outcome.jobs_pending && !outcome.turn_pending) || attempt >= 1) return outcome
    await wait(retryDelay)
  }
}

type Cancellation = { request?: Promise<DshTurnCancelResult>; timer?: NodeJS.Timeout }
const cancellations = new WeakMap<DesktopTurnProjection, Cancellation>()

/** Continue a confirmed pending stop even when the renderer switches conversations. */
export function cancelTrackedTurn(
  api: DshRuntimeApiClient, runtimeId: string, sessionId: string, cause: string,
  current: () => boolean, turn: DesktopTurnProjection | undefined, settle: () => Promise<void>,
  delay = 2000,
): Promise<DshTurnCancelResult> {
  if (!turn) return cancelLocalTurn(api, runtimeId, sessionId, cause, current)
  const job = cancellations.get(turn) ?? {}
  if (job.request) return job.request
  clearTimeout(job.timer)
  cancellations.set(turn, job)
  job.request = cancelLocalTurn(api, runtimeId, sessionId, cause, current, turn).then(async result => {
    if (!current()) return { ...result, accepted: false }
    if (result.accepted && !result.jobs_pending && !result.turn_pending) await settle()
    return result
  }).finally(() => {
    job.request = undefined
    if (!turn.held || !current()) {
      cancellations.delete(turn)
      return
    }
    job.timer = setTimeout(() => {
      if (!current() || !turn.held) return
      void cancelTrackedTurn(api, runtimeId, sessionId, cause, current, turn, settle, Math.min(delay * 2, 30_000))
        .catch(error => console.warn('[desktop] cancellation pending reconciliation', { sessionId, error }))
    }, delay).unref()
  })
  return job.request
}

/** Keep ownership until the terminal batch has actually been acknowledged. */
export async function persistTerminal(
  projections: Map<string, ActiveProjection>, sessionId: string, turn: DesktopTurnProjection,
  release: () => void,
): Promise<void> {
  for (const delay of [0, 500, 2000, 8000, 30000]) {
    if (delay) await wait(delay, undefined, { ref: false })
    const active = projections.get(sessionId)
    if (active?.turn !== turn || turn.held || turn.revoked) return
    try {
      await turn.flush(true)
    } catch {
      continue
    }
    if (projections.get(sessionId) === active && !turn.held) {
      active.stop()
      projections.delete(sessionId)
      release()
    }
    return
  }
  console.warn('[desktop] terminal history pending recovery', { sessionId, messageId: turn.messageId })
}
