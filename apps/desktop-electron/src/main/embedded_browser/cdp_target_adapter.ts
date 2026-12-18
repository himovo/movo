import {
  OPTIONAL_NOOP_METHODS,
  isMethodNotFound,
  shouldActivateOnCommand,
  withCdpCommandTimeout,
} from './cdp_command_policy'
import { traceBrowserCommand } from './command_trace'
import { withPlatformEditingCommand } from './electron_input_bridge'
import { toTargetInfo } from './target_broadcaster'
import type { CdpTargetInfo, TabTargetDriver } from './types'
import { isAllowedEmbeddedUrl } from './url_policy'

export interface TargetEventSink {
  (sessionId: string, method: string, params: Record<string, unknown>): void
}

export class CdpTargetAdapter {
  private readonly sinks = new Map<string, TargetEventSink>()
  private readonly childSessionToParent = new Map<string, string>()
  private disposeDebuggerListeners: Array<() => void> = []
  private readonly disposeDialogListener: (() => void) | undefined
  private readonly disposeCrashListener: (() => void) | undefined
  private attaching: Promise<void> | null = null
  private closed = false
  // Cancellation belongs to this target, resetting per crash epoch so reloaded tabs recover.
  private inFlight = new AbortController()

  constructor(private readonly driver: TabTargetDriver) {
    this.driver.onDestroyed(() => this.handleDestroyed())
    this.disposeDialogListener = this.driver.onDialogEvent?.((method, params) =>
      this.forwardEvent(method, params, ''),
    )
    this.disposeCrashListener = this.driver.onRendererCrashed?.((reason) =>
      this.handleRendererCrashed(reason),
    )
  }

  get targetId(): string { return this.driver.targetId }
  hasSubscribers(): boolean { return this.sinks.size > 0 }

  ownsSession(sessionId: string): boolean {
    return this.sinks.has(sessionId) || this.childSessionToParent.has(sessionId)
  }

  targetInfo(attachedOverride?: boolean): CdpTargetInfo {
    return toTargetInfo(this.driver, attachedOverride ?? this.sinks.size > 0)
  }

  async attachSession(pageSessionId: string, sink: TargetEventSink): Promise<CdpTargetInfo> {
    this.sinks.set(pageSessionId, sink)
    await this.ensureDebuggerAttached()
    return this.targetInfo(true)
  }

  detachSession(pageSessionId: string): void {
    this.sinks.delete(pageSessionId)
    for (const [childId, parentId] of this.childSessionToParent.entries()) {
      if (parentId === pageSessionId) this.childSessionToParent.delete(childId)
    }
    if (this.sinks.size === 0) this.detachDebugger()
  }

  async execute(
    sessionId: string,
    method: string,
    params: Record<string, unknown> = {},
  ): Promise<unknown> {
    if (this.closed || !this.ownsSession(sessionId)) {
      throw new Error(`Unknown CDP target session: ${sessionId}`)
    }
    const isTopLevelSession = this.sinks.has(sessionId)
    if (method === 'Page.navigate') {
      const url = String(params.url || '').trim()
      if (!url || !isAllowedEmbeddedUrl(url)) {
        throw new Error(`Disallowed navigation URL: ${url || '<empty>'}`)
      }
      this.driver.activateFromAgent()
    } else if (shouldActivateOnCommand(method)) {
      this.driver.activateFromAgent()
    }
    const trace = traceBrowserCommand(this.targetId, method)
    trace('received')
    await this.ensureDebuggerAttached()
    trace('attached')
    if (isTopLevelSession && method === 'Input.dispatchMouseEvent') {
      this.driver.showAgentPointer?.(params)
    }
    if (
      method === 'Page.handleJavaScriptDialog'
      && this.driver.respondToNativeDialog?.(params.accept === true, String(params.promptText ?? ''))
    ) {
      return {}
    }
    const childSessionId = isTopLevelSession ? undefined : sessionId
    const signal = this.inFlight.signal
    try {
      trace('sent')
      const result = await withCdpCommandTimeout(
        method,
        this.driver.debuggerPort().sendCommand(method, withPlatformEditingCommand(method, params), childSessionId),
        signal,
      )
      trace('complete')
      return result ?? {}
    } catch (error) {
      trace('failed')
      if (OPTIONAL_NOOP_METHODS.has(method) && isMethodNotFound(error)) return {}
      throw error
    }
  }

  dispose(): void {
    this.closed = true
    this.driver.cancelPendingDialogs?.()
    this.disposeDialogListener?.()
    this.disposeCrashListener?.()
    this.inFlight.abort(new Error('Browser target disconnected'))
    this.sinks.clear()
    this.childSessionToParent.clear()
    this.detachDebugger()
  }

  private async ensureDebuggerAttached(): Promise<void> {
    if (this.closed || this.driver.isDestroyed()) {
      throw new Error(`Target ${this.driver.targetId} is destroyed`)
    }
    const port = this.driver.debuggerPort()
    if (port.isAttached() && this.disposeDebuggerListeners.length > 0) return
    if (this.attaching) {
      await this.attaching
      return
    }
    this.attaching = (async () => {
      await this.driver.ensureReady()
      if (this.closed || this.driver.isDestroyed()) {
        throw new Error(`Target ${this.driver.targetId} was destroyed while attaching`)
      }
      if (!port.isAttached()) port.attach('1.3')
      if (this.disposeDebuggerListeners.length === 0) {
        this.disposeDebuggerListeners.push(
          port.onMessage((method, params, childId) => this.forwardEvent(method, params, childId)),
          port.onDetach(() => this.driver.cancelPendingDialogs?.()),
        )
      }
    })()
    try {
      await this.attaching
    } finally {
      this.attaching = null
    }
  }

  private forwardEvent(method: string, params: Record<string, unknown>, childSessionId: string): void {
    if (childSessionId) {
      const parentId = this.childSessionToParent.get(childSessionId)
      if (!parentId) return
      this.sinks.get(parentId)?.(childSessionId, method, params)
      return
    }
    if (method === 'Target.attachedToTarget' && typeof params.sessionId === 'string') {
      const firstParent = this.sinks.keys().next().value as string | undefined
      if (firstParent) this.childSessionToParent.set(params.sessionId, firstParent)
    } else if (method === 'Target.detachedFromTarget' && typeof params.sessionId === 'string') {
      this.childSessionToParent.delete(params.sessionId)
    }
    for (const [pageSessionId, sink] of this.sinks.entries()) sink(pageSessionId, method, params)
  }

  private detachDebugger(): void {
    this.driver.cancelPendingDialogs?.()
    for (const dispose of this.disposeDebuggerListeners.splice(0)) dispose()
    if (this.driver.isDestroyed()) return
    try {
      const port = this.driver.debuggerPort()
      if (port.isAttached()) port.detach()
    } catch {
      // Ignore detach races during shutdown.
    }
  }

  private handleRendererCrashed(reason: string): void {
    this.driver.cancelPendingDialogs?.()
    const failedEpoch = this.inFlight
    this.inFlight = new AbortController()
    failedEpoch.abort(new Error(`Browser renderer process exited (${reason})`))
    this.childSessionToParent.clear()
    this.forwardEvent('Inspector.targetCrashed', {}, '')
  }

  private handleDestroyed(): void {
    this.closed = true
    this.disposeDialogListener?.()
    this.disposeCrashListener?.()
    this.inFlight.abort(new Error('Browser target closed'))
    this.sinks.clear()
    this.childSessionToParent.clear()
    for (const dispose of this.disposeDebuggerListeners.splice(0)) dispose()
  }
}
