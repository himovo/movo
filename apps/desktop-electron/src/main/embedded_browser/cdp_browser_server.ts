import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { Duplex } from 'node:stream'
import { WebSocketServer } from 'ws'
import { CdpBrowserConnection } from './cdp_browser_connection'
import { CdpTargetAdapter } from './cdp_target_adapter'
import type { EmbeddedBrowserCdpEndpoint, EmbeddedBrowserCdpProvider } from './types'

const SESSION_ROUTE_PATTERN = /^\/cdp\/session\/([^/?#]+)$/

export class CdpBrowserServer {
  private readonly token = randomBytes(24).toString('base64url')
  private readonly adapters = new Map<string, CdpTargetAdapter>()
  private readonly connections = new Set<CdpBrowserConnection>()
  private httpServer: Server | null = null
  private wsServer: WebSocketServer | null = null
  private endpointValue: EmbeddedBrowserCdpEndpoint | null = null

  constructor(private readonly provider: EmbeddedBrowserCdpProvider) {}

  endpoint(): EmbeddedBrowserCdpEndpoint | null {
    return this.endpointValue ? { ...this.endpointValue } : null
  }

  sessionWsEndpoint(sessionId: string): string {
    if (!this.endpointValue) {
      throw new Error('Embedded Browser CDP server has not started')
    }
    const encodedSession = encodeURIComponent(sessionId)
    const encodedToken = encodeURIComponent(this.endpointValue.token)
    return `${this.endpointValue.baseUrl}/cdp/session/${encodedSession}?token=${encodedToken}`
  }

  async start(): Promise<EmbeddedBrowserCdpEndpoint> {
    if (this.endpointValue) return { ...this.endpointValue }
    const httpServer = createServer((_req, res) => {
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'Not found' }))
    })
    const wsServer = new WebSocketServer({ noServer: true })
    httpServer.on('upgrade', (request, socket, head) => {
      this.handleUpgrade(wsServer, request, socket, head)
    })
    await new Promise<void>((resolve, reject) => {
      httpServer.once('error', reject)
      httpServer.listen(0, '127.0.0.1', () => {
        httpServer.off('error', reject)
        resolve()
      })
    })
    const address = httpServer.address()
    if (!address || typeof address === 'string') {
      throw new Error('Failed to bind loopback Embedded Browser CDP server')
    }
    this.httpServer = httpServer
    this.wsServer = wsServer
    this.endpointValue = {
      baseUrl: `ws://127.0.0.1:${address.port}`,
      token: this.token,
      port: address.port,
    }
    return { ...this.endpointValue }
  }

  async close(): Promise<void> {
    for (const connection of [...this.connections]) {
      connection.close()
    }
    this.connections.clear()
    for (const adapter of this.adapters.values()) {
      adapter.dispose()
    }
    this.adapters.clear()
    await new Promise<void>((resolve) => {
      if (!this.wsServer) return resolve()
      this.wsServer.close(() => resolve())
    })
    await new Promise<void>((resolve) => {
      if (!this.httpServer) return resolve()
      this.httpServer.close(() => resolve())
    })
    this.wsServer = null
    this.httpServer = null
    this.endpointValue = null
  }

  private handleUpgrade(
    wsServer: WebSocketServer,
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
  ): void {
    const parsed = parseSessionUpgrade(request.url || '')
    if (!parsed) {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n')
      socket.destroy()
      return
    }
    if (!tokensMatch(parsed.token, this.token)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n')
      socket.destroy()
      return
    }
    wsServer.handleUpgrade(request, socket, head, (ws) => {
      const connection = new CdpBrowserConnection(
        parsed.sessionId,
        ws,
        this.provider,
        (sid, targetId) => this.resolveAdapter(sid, targetId),
        (flatSessionId) => this.findAdapterByFlatSession(flatSessionId),
      )
      this.connections.add(connection)
      ws.on('message', (data) => {
        void connection.handleRawMessage(String(data))
      })
      const cleanup = () => {
        connection.close()
        this.connections.delete(connection)
        this.pruneIdleAdapters()
      }
      ws.once('close', cleanup)
      ws.once('error', cleanup)
    })
  }

  private async resolveAdapter(
    sessionId: string,
    targetId: string,
  ): Promise<CdpTargetAdapter | null> {
    const driver = await this.provider.getTarget(sessionId, targetId)
    if (!driver || driver.isDestroyed()) return null
    const key = `${sessionId}::${targetId}`
    let adapter = this.adapters.get(key)
    if (!adapter) {
      adapter = new CdpTargetAdapter(driver)
      this.adapters.set(key, adapter)
      driver.onDestroyed(() => {
        this.adapters.delete(key)
      })
    }
    return adapter
  }

  private findAdapterByFlatSession(flatSessionId: string): CdpTargetAdapter | null {
    for (const adapter of this.adapters.values()) {
      if (adapter.ownsSession(flatSessionId)) return adapter
    }
    return null
  }

  private pruneIdleAdapters(): void {
    for (const [key, adapter] of this.adapters.entries()) {
      if (!adapter.hasSubscribers()) {
        adapter.dispose()
        this.adapters.delete(key)
      }
    }
  }
}

function parseSessionUpgrade(rawUrl: string): { sessionId: string; token: string } | null {
  try {
    const url = new URL(rawUrl, 'http://127.0.0.1')
    const match = SESSION_ROUTE_PATTERN.exec(url.pathname)
    if (!match?.[1]) return null
    const sessionId = decodeURIComponent(match[1]).trim()
    if (!sessionId) return null
    return {
      sessionId,
      token: url.searchParams.get('token') ?? '',
    }
  } catch {
    return null
  }
}

function tokensMatch(candidate: string, expected: string): boolean {
  const left = Buffer.from(candidate, 'utf8')
  const right = Buffer.from(expected, 'utf8')
  if (left.length !== right.length) return false
  return timingSafeEqual(left, right)
}
