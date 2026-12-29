import type { DshExecutionEvent } from '../../shared/contracts'
import { DesktopPolicyDeniedError, type DesktopBindingClient } from './desktop_binding_client'

const BATCH_DELAY_MS = 80
const MAX_BATCH = 200
const MAX_PROJECTION_ATTEMPTS = 3
const RETRY_BASE_DELAY_MS = 50

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function isTerminal(event: DshExecutionEvent) {
  return event.type === 'run.completed' || event.type === 'run.failed' || event.type === 'run.cancelled'
}

/** Ordered asynchronous persistence; DSH remains the execution/event authority. */
export class DesktopTurnProjection {
  private deferredEnd: DshExecutionEvent | null = null
  held = false
  revoked = false
  ended = false

  holdTerminal(): void {
    if (!this.ended) this.held = true
  }

  releaseTerminal(): boolean {
    this.held = false
    if (this.deferredEnd) this.accept(this.deferredEnd)
    return this.ended
  }

  private pending: DshExecutionEvent[] = []
  private timer: NodeJS.Timeout | null = null
  private flushing: Promise<void> | null = null
  private closeRequested = false
  private closed = false

  constructor(
    private readonly bindings: DesktopBindingClient,
    private readonly sessionId: string,
    readonly messageId: string,
    private readonly onAuthorizationRevoked?: () => Promise<void>,
  ) {}

  accept(event: DshExecutionEvent): void {
    if (this.closed || this.ended || this.revoked) return
    if (isTerminal(event)) {
      if (this.held) {
        this.deferredEnd ??= event
        return
      }
      this.ended = true
    }
    this.pending.push(event)
    if (this.pending.length >= MAX_BATCH || isTerminal(event)) {
      void this.flush(isTerminal(event)).catch(error => {
        console.error('[desktop] failed to persist Code history batch', {
          sessionId: this.sessionId, messageId: this.messageId, error,
        })
      })
    }
    else if (!this.timer) {
      this.timer = setTimeout(() => {
        void this.flush(false).catch(error => {
          console.error('[desktop] failed to persist Code history batch', {
            sessionId: this.sessionId, messageId: this.messageId, error,
          })
        })
      }, BATCH_DELAY_MS)
    }
  }

  async flush(close: boolean): Promise<void> {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.closeRequested ||= close
    if (this.flushing) return await this.flushing
    const operation = this.drainPending()
    this.flushing = operation
    try {
      await operation
    } finally {
      if (this.flushing === operation) this.flushing = null
    }
  }

  private async drainPending(): Promise<void> {
    // Slice only when the previous request finishes so incoming events combine
    // into bounded batches instead of a long queue of tiny HTTP requests.
    while (this.pending.length) {
      await this.projectWithRetry(this.pending.splice(0, MAX_BATCH))
    }
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (this.closeRequested) this.closed = true
  }

  private async projectWithRetry(batch: DshExecutionEvent[]): Promise<void> {
    let lastError: unknown
    for (let attempt = 1; attempt <= MAX_PROJECTION_ATTEMPTS; attempt += 1) {
      try {
        await this.bindings.projectEvents(this.sessionId, this.messageId, batch)
        return
      } catch (error) {
        lastError = error
        if (error instanceof DesktopPolicyDeniedError) {
          this.revoked = true
          void this.onAuthorizationRevoked?.().catch(() => console.warn('[desktop] capability revocation pending'))
          throw error
        }
        if (attempt < MAX_PROJECTION_ATTEMPTS) await delay(RETRY_BASE_DELAY_MS * attempt)
      }
    }
    // Keep the uncommitted events available for an explicit later flush. The
    // caller still receives the error, so audit persistence failures are never
    // silently reported as successful.
    this.pending.unshift(...batch)
    throw lastError
  }

  async fail(message: string, cursor: number): Promise<void> {
    this.accept({
      v: 3, event_id: `desktop:${this.messageId}:failure`, id: `desktop:${this.messageId}:failure`,
      ts: Date.now(), type: 'run.failed', revision: Math.max(1, cursor),
      stream_seq: cursor, stream_seq_end: cursor, payload: { reason: 'desktop_runtime_error', message },
    })
    await this.flush(true)
  }

  async cancel(reason: string, cursor: number): Promise<void> {
    if (this.revoked) {
      await this.bindings.cancelTurn(this.sessionId, reason, this.messageId)
      return
    }
    this.releaseTerminal()
    this.accept({
      v: 3, event_id: `desktop:${this.messageId}:cancelled`, id: `desktop:${this.messageId}:cancelled`,
      ts: Date.now(), type: 'run.cancelled', revision: Math.max(1, cursor),
      stream_seq: cursor, stream_seq_end: cursor, payload: { reason },
    })
    await this.flush(true)
  }
}
