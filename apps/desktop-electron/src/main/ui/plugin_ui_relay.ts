import { createServer, request as httpRequest, type ClientRequest, type IncomingMessage, type ServerResponse } from 'node:http'
import { request as httpsRequest } from 'node:https'
import type { Duplex } from 'node:stream'
import type { SettingsStore } from '../settings/store'

export class PluginUiRelay {
  private readonly server = createServer((request, response) => this.proxy(request, response))
  private readonly requests = new Set<ClientRequest>()
  private remote: URL | null = null
  private origin = ''

  constructor(private readonly settings: SettingsStore) {
    this.server.on('upgrade', (request, socket, head) => this.upgrade(request, socket, head))
  }

  async start(uiUrl: string): Promise<void> {
    const uiHost = new URL(uiUrl).hostname
    if (!['localhost', '127.0.0.1'].includes(uiHost)) throw new Error('Desktop UI must use a loopback origin')
    await new Promise<void>((resolve, reject) => {
      this.server.once('error', reject)
      this.server.listen(0, uiHost, resolve)
    })
    const address = this.server.address()
    if (!address || typeof address === 'string') throw new Error('Plugin UI relay did not allocate a port')
    this.origin = `http://${uiHost}:${address.port}`
  }

  register(launchUrl: string): string {
    const remote = new URL(launchUrl)
    const service = new URL(this.settings.get().backend_url)
    const loopback = ['localhost', '127.0.0.1'].includes(remote.hostname) &&
      ['localhost', '127.0.0.1'].includes(service.hostname)
    if (!['http:', 'https:'].includes(remote.protocol) ||
        (!loopback && remote.hostname !== service.hostname && !remote.hostname.endsWith(`.${service.hostname}`)) ||
        remote.username || remote.password || remote.pathname !== '/launch' ||
        !remote.searchParams.get('ticket') || remote.origin === service.origin || !this.origin) {
      throw new Error('Invalid plugin UI launch URL')
    }
    this.remote = new URL(remote.origin)
    return `${this.origin}${remote.pathname}${remote.search}`
  }

  async close(): Promise<void> {
    this.remote = null
    for (const request of this.requests) request.destroy()
    this.server.closeAllConnections()
    await new Promise<void>((resolve, reject) => this.server.close(error => error ? reject(error) : resolve()))
  }

  private target(request: IncomingMessage): URL | null {
    if (!this.remote || !this.origin || request.headers.host !== new URL(this.origin).host) return null
    const path = new URL(request.url || '/', this.origin)
    if (path.pathname.startsWith('//')) return null
    return new URL(`${path.pathname}${path.search}`, this.remote)
  }

  private headers(request: IncomingMessage, target: URL): Record<string, string | string[] | undefined> {
    const headers: Record<string, string | string[] | undefined> = {
      ...request.headers,
      host: target.host,
    }
    if (request.headers.origin) headers.origin = target.origin
    return headers
  }

  private proxy(request: IncomingMessage, response: ServerResponse): void {
    const target = this.target(request)
    if (!target || (request.method !== 'GET' && request.method !== 'HEAD' &&
        request.headers.origin !== this.origin)) {
      response.writeHead(403).end()
      return
    }
    const send = target.protocol === 'https:' ? httpsRequest : httpRequest
    const upstream = send(target, { method: request.method, headers: this.headers(request, target) }, result => {
      if (response.destroyed) { result.destroy(); return }
      const headers = { ...result.headers }
      if (headers['set-cookie']) {
        headers['set-cookie'] = headers['set-cookie'].map(cookie => cookie.replace(/;\s*secure(?=;|$)/gi, ''))
      }
      response.writeHead(result.statusCode || 502, headers)
      result.pipe(response)
    })
    this.requests.add(upstream)
    upstream.once('close', () => this.requests.delete(upstream))
    response.once('close', () => upstream.destroy())
    upstream.on('error', () => { if (!response.headersSent) response.writeHead(502).end() })
    request.pipe(upstream)
  }

  private upgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
    const target = this.target(request)
    if (!target || new URL(request.url || '/', this.origin).pathname !== '/api/remote.mux' ||
        request.headers.origin !== this.origin) { socket.destroy(); return }
    const send = target.protocol === 'https:' ? httpsRequest : httpRequest
    const upstream = send(target, { headers: this.headers(request, target) })
    upstream.on('upgrade', (result, tunnel, upstreamHead) => {
      socket.write(`HTTP/1.1 101 Switching Protocols\r\n${Object.entries(result.headers)
        .map(([key, value]) => `${key}: ${value}`).join('\r\n')}\r\n\r\n`)
      if (head.length) tunnel.write(head)
      if (upstreamHead.length) socket.write(upstreamHead)
      socket.pipe(tunnel).pipe(socket)
      socket.on('error', () => tunnel.destroy())
      tunnel.on('error', () => socket.destroy())
    })
    upstream.on('response', result => { result.resume(); socket.destroy() })
    upstream.on('error', () => socket.destroy())
    upstream.end()
  }
}
