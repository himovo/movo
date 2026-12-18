import type { CdpTargetInfo, SessionTargetEvents, TabTargetDriver } from './types'

export class SessionTargetBroadcaster {
  private readonly subscribers = new Set<SessionTargetEvents>()

  subscribe(handlers: SessionTargetEvents): () => void {
    this.subscribers.add(handlers)
    return () => this.subscribers.delete(handlers)
  }

  clear(): void {
    this.subscribers.clear()
  }

  emitCreated(slot: TabTargetDriver): void {
    const info = toTargetInfo(slot)
    for (const sub of this.subscribers) sub.onTargetCreated?.(info)
  }

  emitChanged(slot: TabTargetDriver): void {
    if (slot.isDestroyed()) return
    const info = toTargetInfo(slot)
    for (const sub of this.subscribers) sub.onTargetInfoChanged?.(info)
  }

  emitDestroyed(tabId: string): void {
    for (const sub of this.subscribers) sub.onTargetDestroyed?.(tabId)
  }
}

export function toTargetInfo(slot: TabTargetDriver, attached = false): CdpTargetInfo {
  return {
    targetId: slot.targetId,
    type: 'page',
    title: slot.title(),
    url: slot.url() || 'about:blank',
    attached,
    ...(slot.openerTargetId ? { openerId: slot.openerTargetId } : {}),
    canAccessOpener: false,
  }
}
