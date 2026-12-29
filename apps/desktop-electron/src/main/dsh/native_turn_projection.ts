import type { DshExecutionEvent, DshNativeEvent } from '../../shared/contracts'
import { projectNativeEvent } from './native_event_projector'

/** Resolve text-only assistant messages after the next native event reveals
 * whether the message was a progress update or the final answer. */
export class NativeTurnProjection {
  private pending: DshExecutionEvent | null = null

  private readonly deferred: DshExecutionEvent[] = []

  constructor(private readonly sessionId: string) {}

  accept(native: DshNativeEvent): DshExecutionEvent[] {
    if (native.nativeType === 'step/start') return this.releaseAsCommentary()
    const projected = projectNativeEvent(this.sessionId, native)
    if (!projected) return []
    if (projected.item_kind === 'steering' && this.pending) {
      if (projected.payload.phase === 'incorporated') return [...this.releaseAsCommentary(), projected]
      this.deferred.push(projected)
      return []
    }
    if (projected.type === 'item.completed' && projected.item_kind === 'final_answer') {
      const previous = this.releaseAsCommentary()
      this.pending = projected
      return previous
    }
    if (projected.type === 'item.delta' && projected.item_kind === 'final_answer') {
      return [...this.releaseAsCommentary(), projected]
    }
    if (projected.type === 'run.completed') {
      const final = this.pending
      this.pending = null
      return final ? [final, ...this.deferred.splice(0), projected] : [projected]
    }
    if (projected.type === 'run.failed' || projected.type === 'run.cancelled') {
      return [...this.releaseAsCommentary(), projected]
    }
    if (projected.item_kind === 'tool' || projected.item_kind === 'commentary') {
      return [...this.releaseAsCommentary(), projected]
    }
    return [projected]
  }

  private releaseAsCommentary(): DshExecutionEvent[] {
    if (!this.pending) return []
    const pending = this.pending
    this.pending = null
    return [{ ...pending, item_kind: 'commentary', payload: {
      ...pending.payload, retract_provisional: true,
    } }, ...this.deferred.splice(0)]
  }
}
