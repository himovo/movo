import { randomUUID } from 'node:crypto'
import { WebSocket } from 'ws'
import { CdpTargetAdapter } from './cdp_target_adapter'
import { toTargetInfo } from './target_broadcaster'
import type { CdpTargetInfo, EmbeddedBrowserCdpProvider } from './types'

interface CdpWireRequest {
  id: number
  method: string
  params?: Record<string, unknown>
  sessionId?: string
}

export class CdpBrowserConnection {
  private discoverTargets = false
  private autoAttach = false
  private readonly targetToPageSession = new Map<string, string>()
  private readonly pageSessionToTarget = new Map<string, string>()
  private readonly unsubscribeTargets: () => void
  private closed = false

  constructor(
    private readonly sessionId: string,
    private readonly socket: WebSocket,
    private readonly provider: EmbeddedBrowserCdpProvider,
    private readonly resolveAdapter: (sessionId: string, targetId: string) => Promise<CdpTargetAdapter | null>,
    private readonly findAdapterByFlatSession: (flatSessionId: string) => CdpTargetAdapter | null,
  ) {
    this.unsubscribeTargets = this.provider.subscribeSessionTargets(this.sessionId, {
      onTargetCreated: (info) => void this.handleTargetCreated(info),
      onTargetInfoChanged: (info) => this.handleTargetInfoChanged(info),
      onTargetDestroyed: (targetId) => this.handleTargetDestroyed(targetId),
    })
  }

  async handleRawMessage(raw: string): Promise<void> {
    if (this.closed) return
    let request: CdpWireRequest
    try {
      request = JSON.parse(raw) as CdpWireRequest
    } catch {
      return
    }
    if (!Number.isInteger(request.id) || typeof request.method !== 'string') return

    try {
      const result = request.sessionId
        ? await this.handleSessionCommand(request.sessionId, request.method, request.params)
        : await this.handleBrowserCommand(request.method, request.params ?? {})
      this.send({
        id: request.id,
        ...(request.sessionId ? { sessionId: request.sessionId } : {}),
        result,
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const code = /wasn't found|not found|Unknown CDP method/i.test(message) ? -32601 : -32000
      this.send({
        id: request.id,
        ...(request.sessionId ? { sessionId: request.sessionId } : {}),
        error: { code, message },
      })
    }
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.unsubscribeTargets()
    for (const [targetId, pageSessionId] of this.targetToPageSession.entries()) {
      const adapter = this.findAdapterByFlatSession(pageSessionId)
      adapter?.detachSession(pageSessionId)
      this.targetToPageSession.delete(targetId)
      this.pageSessionToTarget.delete(pageSessionId)
    }
  }

  private async handleSessionCommand(
    flatSessionId: string,
    method: string,
    params?: Record<string, unknown>,
  ): Promise<unknown> {
    const adapter = this.findAdapterByFlatSession(flatSessionId)
    if (!adapter) throw new Error(`Session ${flatSessionId} is not attached`)
    return await adapter.execute(flatSessionId, method, params ?? {})
  }

  private async handleBrowserCommand(
    method: string,
    params: Record<string, unknown>,
  ): Promise<unknown> {
    switch (method) {
      case 'Browser.getVersion':
        return {
          protocolVersion: '1.3',
          product: `Chrome/${process.versions.chrome || '134.0.0.0'}`,
          revision: '@0',
          userAgent: `Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome || '134.0.0.0'} Safari/537.36`,
          jsVersion: process.versions.v8 || '13.4',
        }
      case 'Browser.getWindowForTarget':
        return {
          windowId: 1,
          bounds: { left: 0, top: 0, width: 1280, height: 800, windowState: 'normal' },
        }
      case 'Browser.setWindowBounds':
        return {}
      case 'Target.getBrowserContexts':
        return { browserContextIds: [] }
      case 'Target.getTargets': {
        const targets = await this.provider.listTargets(this.sessionId)
        return {
          targetInfos: targets.map((driver) =>
            toTargetInfo(driver, this.targetToPageSession.has(driver.targetId)),
          ),
        }
      }
      case 'Target.setDiscoverTargets': {
        this.discoverTargets = Boolean(params.discover)
        if (this.discoverTargets) {
          const targets = await this.provider.listTargets(this.sessionId)
          for (const driver of targets) {
            this.sendEvent('Target.targetCreated', {
              targetInfo: toTargetInfo(driver, this.targetToPageSession.has(driver.targetId)),
            })
          }
        }
        return {}
      }
      case 'Target.setAutoAttach': {
        this.autoAttach = Boolean(params.autoAttach)
        if (this.autoAttach) {
          const targets = await this.provider.listTargets(this.sessionId)
          for (const driver of targets) await this.attachTarget(driver.targetId)
        }
        return {}
      }
      case 'Target.attachToTarget': {
        const sessionId = await this.attachTarget(String(params.targetId || ''))
        return { sessionId }
      }
      case 'Target.detachFromTarget': {
        const targetId = this.pageSessionToTarget.get(String(params.sessionId || ''))
        if (targetId) this.detachTarget(targetId)
        return {}
      }
      case 'Target.createTarget': {
        const driver = await this.provider.createTarget(this.sessionId, String(params.url || 'about:blank'))
        if (this.autoAttach) await this.attachTarget(driver.targetId)
        return { targetId: driver.targetId }
      }
      case 'Target.closeTarget':
        return { success: await this.provider.closeTarget(this.sessionId, String(params.targetId || '')) }
      case 'Target.activateTarget':
        await this.provider.activateTarget(this.sessionId, String(params.targetId || ''))
        return {}
      default:
        throw new Error(`Unknown CDP method: ${method}`)
    }
  }

  private async attachTarget(targetId: string): Promise<string> {
    const existing = this.targetToPageSession.get(targetId)
    if (existing) return existing
    const adapter = await this.resolveAdapter(this.sessionId, targetId)
    if (!adapter) throw new Error(`Target not found in session: ${targetId}`)
    const pageSessionId = `cdp-${randomUUID()}`
    this.targetToPageSession.set(targetId, pageSessionId)
    this.pageSessionToTarget.set(pageSessionId, targetId)
    const targetInfo = await adapter.attachSession(pageSessionId, (sid, method, eventParams) => {
      this.send({ sessionId: sid, method, params: eventParams })
    })
    this.sendEvent('Target.attachedToTarget', {
      sessionId: pageSessionId,
      targetInfo,
      waitingForDebugger: false,
    })
    return pageSessionId
  }

  private detachTarget(targetId: string): void {
    const pageSessionId = this.targetToPageSession.get(targetId)
    if (!pageSessionId) return
    this.findAdapterByFlatSession(pageSessionId)?.detachSession(pageSessionId)
    this.targetToPageSession.delete(targetId)
    this.pageSessionToTarget.delete(pageSessionId)
    this.sendEvent('Target.detachedFromTarget', { sessionId: pageSessionId, targetId })
  }

  private async handleTargetCreated(info: CdpTargetInfo): Promise<void> {
    if (this.closed) return
    if (this.discoverTargets) {
      this.sendEvent('Target.targetCreated', {
        targetInfo: { ...info, attached: this.targetToPageSession.has(info.targetId) },
      })
    }
    if (this.autoAttach && !this.targetToPageSession.has(info.targetId)) {
      await this.attachTarget(info.targetId).catch(() => undefined)
    }
  }

  private handleTargetInfoChanged(info: CdpTargetInfo): void {
    if (this.closed || !this.discoverTargets) return
    this.sendEvent('Target.targetInfoChanged', {
      targetInfo: { ...info, attached: this.targetToPageSession.has(info.targetId) },
    })
  }

  private handleTargetDestroyed(targetId: string): void {
    if (this.closed) return
    this.detachTarget(targetId)
    if (this.discoverTargets) this.sendEvent('Target.targetDestroyed', { targetId })
  }

  private sendEvent(method: string, params: Record<string, unknown>): void {
    this.send({ method, params })
  }

  private send(payload: Record<string, unknown>): void {
    if (!this.closed && this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(payload))
    }
  }
}
