import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { WebSocketServer } from 'ws'

import { KernelRuntime } from '../src/kernel-runtime.mjs'
import { ASKAI_DESKTOP_NATIVE_PRESET_ID } from '../src/desktop-native/desktop-native-preset.mjs'

async function startMockBrowserCdpServer(expectedToken) {
  const connectedPaths = []
  const httpServer = createServer()
  const wss = new WebSocketServer({ noServer: true })

  httpServer.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    if (url.searchParams.get('token') !== expectedToken) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n')
      socket.destroy()
      return
    }
    connectedPaths.push(url.pathname)
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.on('message', (raw) => {
        const msg = JSON.parse(String(raw))
        const reply = (result) => ws.send(JSON.stringify({
          id: msg.id,
          ...(msg.sessionId ? { sessionId: msg.sessionId } : {}),
          result,
        }))
        if (msg.method === 'Target.getBrowserContexts') return reply({ browserContextIds: [] })
        if (msg.method === 'Target.setDiscoverTargets') {
          ws.send(JSON.stringify({
            method: 'Target.targetCreated',
            params: {
              targetInfo: {
                targetId: `target-${url.pathname}`,
                type: 'page',
                title: 'Blank',
                url: 'about:blank',
                attached: false,
                canAccessOpener: false,
              },
            },
          }))
          return reply({})
        }
        if (msg.method === 'Target.setAutoAttach' && !msg.sessionId) {
          ws.send(JSON.stringify({
            method: 'Target.attachedToTarget',
            params: {
              sessionId: 'flat-sess-1',
              targetInfo: {
                targetId: `target-${url.pathname}`,
                type: 'page',
                title: 'Blank',
                url: 'about:blank',
                attached: true,
                canAccessOpener: false,
              },
              waitingForDebugger: false,
            },
          }))
          return reply({})
        }
        if (msg.method === 'Page.getFrameTree') {
          return reply({
            frameTree: {
              frame: {
                id: 'main-frame',
                loaderId: 'loader-1',
                url: 'about:blank',
                domainAndRegistry: '',
                securityOrigin: '://',
                mimeType: 'text/html',
              },
            },
          })
        }
        if (msg.method === 'Browser.getVersion') {
          return reply({
            protocolVersion: '1.3',
            product: 'Chrome/134.0.0.0',
            revision: '@0',
            userAgent: 'Mozilla/5.0',
            jsVersion: '13.4',
          })
        }
        reply({})
      })
    })
  })

  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve))
  const port = httpServer.address().port
  return {
    baseUrl: `ws://127.0.0.1:${port}`,
    connectedPaths,
    async close() {
      await new Promise((resolve) => wss.close(resolve))
      await new Promise((resolve) => httpServer.close(resolve))
    },
  }
}

test('askai-desktop-native mounts persistent PTC, excludes browser_task, and attaches concurrent chrome-devtools-mcp sessions', async () => {
  const root = await mkdtemp(join(tmpdir(), 'askai-desktop-native-test-'))
  const cdpToken = 'secret-cdp-token-12345'
  const cdpServer = await startMockBrowserCdpServer(cdpToken)

  const runtime = new KernelRuntime({
    runtimeId: 'desktop-native-test',
    isolationKey: 'desktop:native:test',
    profileVersion: 'v1',
    storageRoot: root,
    desktopNative: {
      enabled: true,
      browserCdpBaseUrl: cdpServer.baseUrl,
      browserCdpToken: cdpToken,
      enableCua: false,
    },
    modelProfile: {
      profileVersion: 'v1',
      modelInstanceId: 'test-model',
      modelName: 'test-model',
      gatewayUrl: 'http://127.0.0.1:9/model',
      accessToken: 'TEST_MODEL_TOKEN',
      toolProfile: {
        gatewayUrl: 'http://127.0.0.1:9/tools',
        accessToken: 'TEST_TOOL_TOKEN',
        tools: [
          {
            name: 'enterprise_kb_search',
            description: 'Search enterprise knowledge base',
            input_schema: { type: 'object', properties: { query: { type: 'string' } } },
            timeout_ms: 30_000,
            risk_level: 'read',
          },
        ],
        nativeReplacements: [],
      },
    },
  })

  try {
    await runtime.start()
    assert.equal(runtime.isPtcPersistent(), true)

    const sessionOne = await runtime.createSession({
      sessionId: 'sess-one',
      presetId: ASKAI_DESKTOP_NATIVE_PRESET_ID,
    })
    const sessionTwo = await runtime.createSession({
      sessionId: 'sess-two',
      presetId: ASKAI_DESKTOP_NATIVE_PRESET_ID,
    })
    const ordinarySession = await runtime.createSession({
      sessionId: 'sess-ordinary',
    })

    assert.deepEqual(sessionOne.modelTools, ['run_code'])
    assert.deepEqual(sessionTwo.modelTools, ['run_code'])
    assert.ok(!sessionOne.capabilityTools.includes('browser_task'), 'browser_task must be excluded from desktop-native')
    assert.ok(sessionOne.capabilityTools.includes('enterprise_kb_search'), 'enterprise tools must remain available')
    assert.ok(sessionOne.capabilityTools.includes('ask_user_question'))
    assert.ok(sessionOne.capabilityTools.includes('present'))

    assert.ok(sessionOne.workingDirectory, 'native session must expose its actual working directory')
    const browserToolsOne = sessionOne.capabilityTools.filter((name) => name.startsWith('mcp__chrome-devtools-mcp__'))
    const browserToolsTwo = sessionTwo.capabilityTools.filter((name) => name.startsWith('mcp__chrome-devtools-mcp__'))
    const browserToolsOrdinary = ordinarySession.capabilityTools.filter((name) => name.startsWith('mcp__chrome-devtools-mcp__'))

    assert.ok(browserToolsOne.length > 5, 'first desktop-native session must receive chrome-devtools-mcp tools')
    assert.ok(browserToolsTwo.length > 5, 'second concurrent desktop-native session must not be blocked')
    assert.equal(browserToolsOrdinary.length, 0, 'ordinary enterprise session must not inherit desktop browser MCP tools')
  } finally {
    await runtime.dispose()
    await cdpServer.close()
    await rm(root, { recursive: true, force: true })
  }
})
