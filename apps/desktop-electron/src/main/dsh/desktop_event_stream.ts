import { setTimeout as wait } from 'node:timers/promises'
import { isMissingDesktopSession } from './desktop_turn_control'
import type { DshNativeEvent } from '../../shared/contracts'
import type { DshRuntimeApiClient } from './runtime_api_client'

/** A native cursor belongs to a single host session. Keep projector state across reconnects. */
export async function followDesktopEvents(
  api: DshRuntimeApiClient, runtimeId: string, sessionId: string, after: number,
  accept: (event: DshNativeEvent) => void, signal: AbortSignal,
  options: { retryDelays?: number[]; rendererRetryMs?: number } = {},
): Promise<void> {
  const { retryDelays = [250, 500, 1000, 2000, 4000, 8000], rendererRetryMs } = options
  let cursor = after
  let failures = 0
  const base = '/v1/runtimes/' + runtimeId + '/sessions/' + encodeURIComponent(sessionId)
  const receive = (event: DshNativeEvent) => {
    if (signal.aborted || !Number.isSafeInteger(event.cursor) || event.cursor <= cursor) return
    accept(event)
    cursor = event.cursor
    failures = 0
  }
  while (!signal.aborted) {
    try {
      await api.streamNdjson(base + '/event-stream?after=' + cursor, receive, signal)
    } catch {
      // Both a transport error and an unexpected EOF need journal replay.
    }
    if (signal.aborted) return
    // Unlike history projections, renderer subscriptions have no other owner
    // that reopens them. Preserve their projector and cursor across long sleeps.
    const delay = retryDelays[failures++] ?? rendererRetryMs
    if (delay == null) throw new Error('Desktop event stream disconnected')
    await wait(delay, undefined, { signal, ref: false }).catch(() => undefined)
    if (signal.aborted) return
    try {
      const replay = await api.request<{ events: DshNativeEvent[] }>(base + '/events?after=' + cursor)
      for (const event of replay.events) receive(event)
    } catch (error) {
      if (isMissingDesktopSession(error, runtimeId, sessionId)) throw error
      // The subscription also replays after the last successfully consumed cursor.
    }
  }
}
