import { createServer, request as httpRequest, type ClientRequest, type IncomingMessage, type ServerResponse } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { extname, join, normalize, resolve } from 'node:path'
import type { SettingsStore } from '../settings/store'

const MIME: Record<string, string> = {
  '.css': 'text/css', '.gif': 'image/gif', '.html': 'text/html', '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg', '.jpg': 'image/jpeg', '.js': 'text/javascript', '.json': 'application/json',
  '.mjs': 'text/javascript',
  '.map': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff': 'font/woff',
  '.woff2': 'font/woff2', '.wasm': 'application/wasm',
}

export class UiServer {
  private server = createServer((request, response) => void this.handle(request, response))
  private readonly proxyRequests = new Set<ClientRequest>()
  private origin = ''

  constructor(
    private readonly root: string,
    private readonly settings: SettingsStore,
  ) {}

  async start(): Promise<string> {
    await new Promise<void>((resolvePromise, reject) => {
      this.server.once('error', reject)
      this.server.listen(0, '127.0.0.1', () => resolvePromise())
    })
    const address = this.server.address()
    if (!address || typeof address === 'string') throw new Error('UI server did not allocate a port')
    this.origin = `http://127.0.0.1:${address.port}`
    return this.origin
  }

  close(): Promise<void> {
    const closed = new Promise<void>((resolvePromise, reject) => {
      this.server.close(error => error ? reject(error) : resolvePromise())
    })
    // The renderer is still open while the updater prepares to quit. Active
    // SSE/proxy responses otherwise keep server.close() pending indefinitely.
    this.server.closeAllConnections()
    for (const request of this.proxyRequests) request.destroy()
    return closed
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url || '/', this.origin || 'http://127.0.0.1')
    if (url.pathname.startsWith('/askai-api/')) {
      this.proxy(request, response, `${url.pathname.slice('/askai-api'.length)}${url.search}`)
      return
    }
    const relative = normalize(decodeURIComponent(url.pathname)).replace(/^[/\\]+/, '')
    let filePath = resolve(this.root, relative || 'index.html')
    if (!filePath.startsWith(resolve(this.root))) {
      response.writeHead(403).end('Forbidden')
      return
    }
    try {
      if (!(await stat(filePath)).isFile()) throw new Error('not a file')
    } catch {
      filePath = join(this.root, 'index.html')
    }
    response.setHeader('Content-Type', MIME[extname(filePath).toLowerCase()] || 'application/octet-stream')
    response.setHeader('Cache-Control', filePath.endsWith('index.html') ? 'no-cache' : 'public, max-age=31536000, immutable')
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: http: https:; font-src 'self' data:; connect-src *; worker-src 'self' blob:; frame-src 'self' blob: http: https:")
    createReadStream(filePath).pipe(response)
  }

  private proxy(incoming: IncomingMessage, outgoing: ServerResponse, path: string): void {
    const settings = this.settings.get()
    const base = new URL(settings.backend_url || 'http://127.0.0.1:8000')
    const requestFn = base.protocol === 'https:' ? httpsRequest : httpRequest
    const headers = { ...incoming.headers, host: base.host }
    // Use the deployment origin instead of the random loopback port for OAuth.
    if (/^\/api\/auth\/sso\/[^/?]+\/authorize(?:\?|$)/.test(path) && settings.service_url && URL.canParse(settings.service_url)) {
      headers.origin = new URL(settings.service_url).origin
      headers.referer = headers.origin + '/'
    }
    const proxied = requestFn({
      protocol: base.protocol,
      hostname: base.hostname,
      port: base.port,
      method: incoming.method,
      path: `${base.pathname.replace(/\/$/, '')}${path}`,
      headers,
    }, (upstream) => {
      if (outgoing.destroyed) { upstream.destroy(); return }
      outgoing.writeHead(upstream.statusCode || 502, upstream.headers)
      upstream.pipe(outgoing)
    })
    this.proxyRequests.add(proxied)
    proxied.once('close', () => this.proxyRequests.delete(proxied))
    outgoing.once('close', () => proxied.destroy())
    proxied.on('error', (error) => {
      if (outgoing.destroyed) return
      if (outgoing.headersSent) outgoing.destroy(error)
      else outgoing.writeHead(502).end(String(error))
    })
    incoming.pipe(proxied)
  }
}
