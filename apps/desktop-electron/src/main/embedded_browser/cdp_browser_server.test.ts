import assert from 'node:assert/strict'
import test from 'node:test'
import { WebSocket } from 'ws'
import { CdpBrowserServer } from './cdp_browser_server'
import { FakeSessionProvider } from './fake_cdp_targets'

class RpcWsClient {
  private nextId = 1
  private readonly pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
  readonly events: Array<{ sessionId?: string; method: string; params: Record<string, unknown> }> = []

  constructor(readonly ws: WebSocket) {
    ws.on('message', (raw) => {
      const msg = JSON.parse(String(raw)) as {
        id?: number
        sessionId?: string
        method?: string
        params?: Record<string, unknown>
        result?: unknown
        error?: { message: string }
      }
      if (typeof msg.id === 'number') {
        const entry = this.pending.get(msg.id)
        if (!entry) return
        this.pending.delete(msg.id)
        if (msg.error) entry.reject(new Error(msg.error.message))
        else entry.resolve(msg.result)
      } else if (msg.method) {
        this.events.push({ sessionId: msg.sessionId, method: msg.method, params: msg.params ?? {} })
      }
    })
  }

  call<T = Record<string, unknown>>(method: string, params?: Record<string, unknown>, sessionId?: string): Promise<T> {
    const id = this.nextId++
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject })
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    })
  }
}

async function openWs(url: string): Promise<WebSocket> {
  const ws = new WebSocket(url)
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve())
    ws.once('error', reject)
  })
  return ws
}

test('CdpBrowserServer enforces token auth, isolates concurrent sessions, and multiplexes flat CDP sessions', async () => {
  const provider = new FakeSessionProvider()
  const server = new CdpBrowserServer(provider)
  const endpoint = await server.start()

  try {
    await assert.rejects(() => openWs(`${endpoint.baseUrl}/cdp/session/alpha?token=wrong`))
    await assert.rejects(() => openWs(`${endpoint.baseUrl}/invalid/path?token=${endpoint.token}`))

    const wsAlpha = await openWs(server.sessionWsEndpoint('alpha'))
    const wsBeta = await openWs(server.sessionWsEndpoint('beta'))
    const alpha = new RpcWsClient(wsAlpha)
    const beta = new RpcWsClient(wsBeta)

    const alphaTargets = await alpha.call<{ targetInfos: Array<{ targetId: string; url: string }> }>('Target.getTargets')
    const betaTargets = await beta.call<{ targetInfos: Array<{ targetId: string; url: string }> }>('Target.getTargets')
    assert.equal(alphaTargets.targetInfos.length, 1)
    assert.equal(betaTargets.targetInfos.length, 1)
    assert.equal(alphaTargets.targetInfos[0]?.url, 'https://alpha.example.com')
    assert.equal(betaTargets.targetInfos[0]?.url, 'https://beta.example.com')

    await alpha.call('Target.setDiscoverTargets', { discover: true })
    await alpha.call('Target.setAutoAttach', { autoAttach: true, flatten: true, waitForDebuggerOnStart: true })

    const attachedEvt = alpha.events.find((evt) => evt.method === 'Target.attachedToTarget')
    assert.ok(attachedEvt, 'expected Target.attachedToTarget event')
    const flatSessionId = String(attachedEvt.params.sessionId)

    const navResult = await alpha.call<{ frameId: string }>(
      'Page.navigate',
      { url: 'https://www.xiaohongshu.com/explore' },
      flatSessionId,
    )
    assert.equal(navResult.frameId, 'main-frame')

    await alpha.call(
      'Input.dispatchMouseEvent',
      { type: 'mousePressed', x: 50, y: 60, button: 'left', clickCount: 1 },
      flatSessionId,
    )

    const alphaDriver = provider.sessions.get('alpha')![0]!
    assert.equal(alphaDriver.url(), 'https://www.xiaohongshu.com/explore')
    assert.ok(alphaDriver.commands.some(command => command.method === 'Input.dispatchMouseEvent'))
    assert.ok(alphaDriver.activations() >= 2)
    assert.equal(alphaDriver.isDebuggerAttached(), true)

    const created = await alpha.call<{ targetId: string }>('Target.createTarget', { url: 'https://example.org' })
    assert.ok(created.targetId)
    assert.equal((await alpha.call<{ targetInfos: unknown[] }>('Target.getTargets')).targetInfos.length, 2)
    assert.equal((await beta.call<{ targetInfos: unknown[] }>('Target.getTargets')).targetInfos.length, 1)

    await assert.rejects(() => alpha.call('Page.navigate', { url: 'file:///etc/hosts' }, flatSessionId))
    await assert.rejects(() => beta.call('Target.attachToTarget', { targetId: alphaDriver.targetId, flatten: true }))

    wsAlpha.close()
    wsBeta.close()
    const detachDeadline = Date.now() + 1_500
    while (alphaDriver.isDebuggerAttached() && Date.now() < detachDeadline) {
      await new Promise((r) => setTimeout(r, 20))
    }
    assert.equal(alphaDriver.isDebuggerAttached(), false)
  } finally {
    await server.close()
  }
})
