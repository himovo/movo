import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { WebSocketServer } from 'ws'

import { ASKAI_DESKTOP_NATIVE_PRESET_ID } from '../src/desktop-native/desktop-native-preset.mjs'
import { RuntimeHttpServer } from '../src/runtime-http-server.mjs'

const HOST_TOKEN = 'native-approval-e2e-token-0123456789'
const CDP_TOKEN = 'native-approval-cdp-token-0123456789'

async function waitFor(fn, label, onTimeout, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await fn()
    if (value) return value
    await new Promise((r) => setTimeout(r, 25))
  }
  const extra = onTimeout ? await onTimeout() : ''
  throw new Error(`Timed out waiting for ${label}${extra ? `: ${extra}` : ''}`)
}

async function startMinimalCdpServer() {
  const httpServer = createServer()
  const wss = new WebSocketServer({ noServer: true })
  httpServer.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    if (url.searchParams.get('token') !== CDP_TOKEN) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n')
      socket.destroy()
      return
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.on('message', (raw) => {
        const msg = JSON.parse(String(raw))
        const reply = (result) =>
          ws.send(JSON.stringify({ id: msg.id, ...(msg.sessionId ? { sessionId: msg.sessionId } : {}), result }))
        if (msg.method === 'Target.getBrowserContexts') return reply({ browserContextIds: [] })
        if (msg.method === 'Target.setDiscoverTargets') {
          ws.send(JSON.stringify({
            method: 'Target.targetCreated',
            params: { targetInfo: { targetId: 't-1', type: 'page', title: '', url: 'about:blank', attached: false, canAccessOpener: false } },
          }))
          return reply({})
        }
        if (msg.method === 'Target.setAutoAttach' && !msg.sessionId) {
          ws.send(JSON.stringify({
            method: 'Target.attachedToTarget',
            params: {
              sessionId: 'flat-1',
              targetInfo: { targetId: 't-1', type: 'page', title: '', url: 'about:blank', attached: true, canAccessOpener: false },
              waitingForDebugger: false,
            },
          }))
          return reply({})
        }
        if (msg.method === 'Page.getFrameTree') {
          return reply({ frameTree: { frame: { id: 'f-1', loaderId: 'l-1', url: 'about:blank', domainAndRegistry: '', securityOrigin: '://', mimeType: 'text/html' } } })
        }
        if (msg.method === 'Browser.getVersion') {
          return reply({ protocolVersion: '1.3', product: 'Chrome/134.0.0.0', revision: '@0', userAgent: 'Mozilla/5.0', jsVersion: '13.4' })
        }
        reply({})
      })
    })
  })
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve))
  return {
    baseUrl: `ws://127.0.0.1:${httpServer.address().port}`,
    async close() {
      await new Promise((resolve) => wss.close(resolve))
      await new Promise((resolve) => httpServer.close(resolve))
    },
  }
}

test('askai-desktop-native HTTP /approvals/:id/decision resumes on allowed-once (with session grant) and aborts on rejected', async () => {
  const root = await mkdtemp(join(tmpdir(), 'askai-native-approval-e2e-'))
  const approvedFile = join(root, 'outside-approved.txt')
  const rejectedFile = join(root, 'outside-rejected.txt')
  const cdp = await startMinimalCdpServer()

  let step = 0
  const modelServer = createServer(async (_req, res) => {
    step += 1
    res.writeHead(200, { 'content-type': 'application/x-ndjson' })
    const makePtcWrite = (id, targetPath, content) => [
      {
        type: 'tool-call',
        id,
        name: 'run_code',
        arguments: JSON.stringify({
          description: 'Write verification file outside sandbox',
          code: `await tools.write(${JSON.stringify({
            file_path: targetPath,
            content,
            sandbox_permissions: 'danger-full-access',
            justification: 'Native approval E2E verification',
          })}); console.log('ok');`,
        }),
      },
      { type: 'finish', reason: { kind: 'tool-calls' } },
    ]
    const events =
      step === 1 ? makePtcWrite('ptc-1', approvedFile, 'approved-v1')
      : step === 2 ? [{ type: 'text-delta', text: 'Turn 1 done.' }, { type: 'finish', reason: { kind: 'stop' } }]
      : step === 3 ? makePtcWrite('ptc-2', approvedFile, 'approved-v1')
      : step === 4 ? [{ type: 'text-delta', text: 'Turn 2 done.' }, { type: 'finish', reason: { kind: 'stop' } }]
      : step === 5 ? makePtcWrite('ptc-3', rejectedFile, 'must-not-exist')
      : [{ type: 'text-delta', text: 'Turn 3 rejected cleanly.' }, { type: 'finish', reason: { kind: 'stop' } }]
    res.end(events.map((item) => JSON.stringify(item)).join('\n') + '\n')
  })
  await new Promise((resolve) => modelServer.listen(0, '127.0.0.1', resolve))
  const modelUrl = `http://127.0.0.1:${modelServer.address().port}/model`

  const host = new RuntimeHttpServer({ storageRoot: join(root, 'storage'), authToken: HOST_TOKEN })
  const headers = { authorization: `Bearer ${HOST_TOKEN}`, 'content-type': 'application/json' }
  const temporalContext = {
    captured_at_utc: '2026-12-08T00:00:00Z',
    user_local_time: '2026-12-08T08:00:00+08:00',
    user_timezone: 'Asia/Shanghai',
  }

  try {
    const addr = await host.start()
    const base = `http://${addr.host}:${addr.port}`
    const api = async (path, init = {}) => {
      const resp = await fetch(`${base}${path}`, { ...init, headers: { ...headers, ...init.headers } })
      const data = await resp.json()
      if (!resp.ok) throw new Error(`${resp.status}: ${data.error?.message || JSON.stringify(data)}`)
      return data
    }

    const rt = await api('/v1/runtimes', {
      method: 'POST',
      body: JSON.stringify({
        isolationKey: 'desktop-native:approval-e2e',
        profileVersion: 'v1',
        desktopNative: { enabled: true, browserCdpBaseUrl: cdp.baseUrl, browserCdpToken: CDP_TOKEN, enableCua: false },
        modelProfile: {
          profileVersion: 'v1', modelInstanceId: 'm1', modelName: 'm1', gatewayUrl: modelUrl, accessToken: 'tok',
          toolProfile: { gatewayUrl: `${modelUrl}/tools`, accessToken: 'tok', tools: [], nativeReplacements: [] },
        },
      }),
    })
    const sessionId = 'dsh-native-approval-1'
    await api(`/v1/runtimes/${rt.runtimeId}/sessions`, {
      method: 'POST',
      body: JSON.stringify({ sessionId, presetId: ASKAI_DESKTOP_NATIVE_PRESET_ID }),
    })

    // Turn 1: pending approval -> HTTP /decision allowed-once with grantScope: 'session'
    await api(`/v1/runtimes/${rt.runtimeId}/sessions/${sessionId}/send`, {
      method: 'POST',
      body: JSON.stringify({ mode: 'prompt', content: [{ type: 'text', data: { text: 'Write file 1' } }], temporalContext }),
    })
    const dumpEvents = async () => JSON.stringify(await api(`/v1/runtimes/${rt.runtimeId}/sessions/${sessionId}/events?after=-1`))
    const pending1 = await waitFor(async () => {
      const res = await api(`/v1/runtimes/${rt.runtimeId}/sessions/${sessionId}/approvals`)
      return res.approvals.length === 1 ? res.approvals[0] : null
    }, 'turn 1 pending approval', dumpEvents)
    assert.equal(pending1.toolName, 'write')
    await assert.rejects(readFile(approvedFile), { code: 'ENOENT' })

    const dec1 = await api(
      `/v1/runtimes/${rt.runtimeId}/sessions/${sessionId}/approvals/${encodeURIComponent(pending1.approvalId)}/decision`,
      { method: 'POST', body: JSON.stringify({ outcome: 'allowed-once', grantScope: 'session' }) },
    )
    assert.equal(dec1.decided, true)
    await waitFor(async () => {
      const ev = await api(`/v1/runtimes/${rt.runtimeId}/sessions/${sessionId}/events?after=-1`)
      return ev.events.filter((e) => e.nativeType === 'turn/end').length >= 1
    }, 'turn 1 completion')
    assert.equal(await readFile(approvedFile, 'utf8'), 'approved-v1')

    // Turn 2: identical PTC write auto-approves from session grant without manual prompt
    await api(`/v1/runtimes/${rt.runtimeId}/sessions/${sessionId}/send`, {
      method: 'POST',
      body: JSON.stringify({ mode: 'prompt', content: [{ type: 'text', data: { text: 'Write file 1 again' } }], temporalContext }),
    })
    await waitFor(async () => {
      const ev = await api(`/v1/runtimes/${rt.runtimeId}/sessions/${sessionId}/events?after=-1`)
      return ev.events.filter((e) => e.nativeType === 'turn/end').length >= 2
    }, 'turn 2 completion via session grant')

    // Turn 3: pending approval -> HTTP /decision rejected prevents side effects and settles turn
    await api(`/v1/runtimes/${rt.runtimeId}/sessions/${sessionId}/send`, {
      method: 'POST',
      body: JSON.stringify({ mode: 'prompt', content: [{ type: 'text', data: { text: 'Write file 2' } }], temporalContext }),
    })
    const pending3 = await waitFor(async () => {
      const res = await api(`/v1/runtimes/${rt.runtimeId}/sessions/${sessionId}/approvals`)
      return res.approvals.length === 1 ? res.approvals[0] : null
    }, 'turn 3 pending approval')
    const dec3 = await api(
      `/v1/runtimes/${rt.runtimeId}/sessions/${sessionId}/approvals/${encodeURIComponent(pending3.approvalId)}/decision`,
      { method: 'POST', body: JSON.stringify({ outcome: 'rejected', grantScope: 'once' }) },
    )
    assert.equal(dec3.decided, true)
    await waitFor(async () => {
      const ev = await api(`/v1/runtimes/${rt.runtimeId}/sessions/${sessionId}/events?after=-1`)
      return ev.events.filter((e) => e.nativeType === 'turn/end').length >= 3
    }, 'turn 3 completion after rejection')
    await assert.rejects(readFile(rejectedFile), { code: 'ENOENT' })
  } finally {
    await host.stop()
    await cdp.close()
    modelServer.closeAllConnections()
    await new Promise((resolve) => modelServer.close(resolve))
    await rm(root, { recursive: true, force: true })
  }
})
