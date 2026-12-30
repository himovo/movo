import { BrowserWindow } from 'electron'
import { randomUUID } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { join } from 'node:path'
import { CdpBrowserServer } from '../../embedded_browser/cdp_browser_server'
import { EmbeddedBrowserHost } from '../../embedded_browser/embedded_browser_host'
import { DshRuntimeApiClient, RUNTIME_CREATION_TIMEOUT_MS } from '../runtime_api_client'
import type { DshRuntimeLauncher } from '../runtime_launcher'
import { locateMacCuaHelperExecutable } from './cua_helper_locator'
import { SessionSandboxRegistry } from './session_sandbox_dir'

interface SmokeRuntimeResponse {
  runtimeId: string
}

interface SmokeSessionResponse {
  presetId: string
  capabilityTools: string[]
}

interface SmokeCuaStatus {
  supported: boolean
  platform: string
  provider: string | null
  ptcPersistent: boolean
  systemStatus: Record<string, unknown> | null
}

function startLocalSmokePage(): Promise<{ server: Server; url: string }> {
  return new Promise((resolve, reject) => {
    const html = [
      '<!doctype html><html><head><meta charset="utf-8"><title>AskAI Native Smoke</title></head>',
      '<body><h1 id="heading">Native Browser Ready</h1>',
      '<button id="action" onclick="document.title=\'Clicked Native\'">Action</button></body></html>',
    ].join('')
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(html)
    })
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      if (!addr || typeof addr === 'string') {
        reject(new Error('Failed to bind local smoke HTTP server'))
        return
      }
      resolve({ server, url: `http://127.0.0.1:${addr.port}/` })
    })
  })
}

async function waitForTitle(
  host: EmbeddedBrowserHost,
  sessionId: string,
  expected: string,
  timeoutMs = 10_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (host.getState(sessionId).title === expected) return
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`Timed out waiting for title "${expected}", got "${host.getState(sessionId).title}"`)
}

export async function smokeDesktopNativeAutomation(
  launcher: DshRuntimeLauncher,
  tempRoot: string,
): Promise<void> {
  const { server: httpServer, url: testUrl } = await startLocalSmokePage()
  const window = new BrowserWindow({ show: false, width: 1280, height: 800 })
  const embeddedBrowser = new EmbeddedBrowserHost(window)
  const cdpServer = new CdpBrowserServer(embeddedBrowser)
  const cdpEndpoint = await cdpServer.start()
  const api = new DshRuntimeApiClient(() => launcher.connection())
  const isolationKey = `desktop-native-smoke-${randomUUID()}`
  const profileVersion = 'desktop-native-smoke-profile'
  const cuaHelperPath = locateMacCuaHelperExecutable()
  const expectCua = process.platform === 'darwin' || process.platform === 'win32'

  const createNativeRuntime = () =>
    api.request<SmokeRuntimeResponse>('/v1/runtimes', {
      timeoutMs: RUNTIME_CREATION_TIMEOUT_MS,
      method: 'POST',
      body: {
        isolationKey,
        profileVersion,
        desktopNative: {
          enabled: true,
          browserCdpBaseUrl: cdpEndpoint.baseUrl,
          browserCdpToken: cdpEndpoint.token,
          enableCua: expectCua,
          ...(cuaHelperPath ? { cuaHelperPath } : {}),
        },
      },
    })

  try {
    const rt1 = await createNativeRuntime()
    const cuaStatus = await api.request<SmokeCuaStatus>(`/v1/runtimes/${rt1.runtimeId}/cua/status`)
    process.stdout.write(`[dsh-runtime-smoke] CUA provider=${cuaStatus.provider} accessibility=${cuaStatus.systemStatus?.accessibility} screenRecording=${cuaStatus.systemStatus?.screenRecording}\n`)
    if (!cuaStatus.ptcPersistent) {
      throw new Error(`Expected persistent-in-memory PTC in Electron, got: ${JSON.stringify(cuaStatus)}`)
    }
    if (expectCua && !cuaStatus.supported) {
      throw new Error(`Expected native CUA support on ${process.platform}, got: ${JSON.stringify(cuaStatus)}`)
    }

    const sandboxes = new SessionSandboxRegistry(join(tempRoot, 'sandboxes'))
    const sessionAId = `dsh-native-smoke-a-${randomUUID()}`
    const sessionBId = `dsh-native-smoke-b-${randomUUID()}`
    const sandboxA = sandboxes.sandboxDir(sessionAId)
    const sandboxB = sandboxes.sandboxDir(sessionBId)

    const wsA = await api.request<{ workspaceId: string }>(`/v1/runtimes/${rt1.runtimeId}/workspaces`, {
      method: 'POST',
      body: { path: sandboxA, title: 'Native Sandbox A' },
    })
    const wsB = await api.request<{ workspaceId: string }>(`/v1/runtimes/${rt1.runtimeId}/workspaces`, {
      method: 'POST',
      body: { path: sandboxB, title: 'Native Sandbox B' },
    })

    // Create two concurrent askai-desktop-native sessions to prove exclusive:false
    // and isolated session-scoped Browser CDP WebSockets over real WebContentsViews.
    const [sessionA, sessionB] = await Promise.all([
      api.request<SmokeSessionResponse>(`/v1/runtimes/${rt1.runtimeId}/sessions`, {
        method: 'POST',
        body: {
          sessionId: sessionAId,
          workspaceId: wsA.workspaceId,
          presetId: 'askai-desktop-native',
          permissionPreset: 'workspace-write',
        },
      }),
      api.request<SmokeSessionResponse>(`/v1/runtimes/${rt1.runtimeId}/sessions`, {
        method: 'POST',
        body: {
          sessionId: sessionBId,
          workspaceId: wsB.workspaceId,
          presetId: 'askai-desktop-native',
          permissionPreset: 'workspace-write',
        },
      }),
    ])

    for (const [label, item] of [['A', sessionA], ['B', sessionB]] as const) {
      if (item.presetId !== 'askai-desktop-native') {
        throw new Error(`Session ${label} wrong preset: ${item.presetId}`)
      }
      const hasBrowserMcp = item.capabilityTools.some((t) => t.startsWith('mcp__chrome-devtools-mcp__'))
      if (!hasBrowserMcp) {
        throw new Error(`Session ${label} missing chrome-devtools-mcp tools: ${JSON.stringify(item.capabilityTools)}`)
      }
      if (expectCua && !item.capabilityTools.includes('cua')) {
        throw new Error(`Session ${label} missing native cua tool: ${JSON.stringify(item.capabilityTools)}`)
      }
    }

    await embeddedBrowser.openPane(sessionAId, testUrl)
    embeddedBrowser.setBounds(sessionAId, { x: 0, y: 0, width: 900, height: 700 })
    await waitForTitle(embeddedBrowser, sessionAId, 'AskAI Native Smoke')
    if (embeddedBrowser.getState(sessionBId).url !== 'about:blank') {
      throw new Error('Session B browser state leaked URL from Session A')
    }

    await api.request(`/v1/runtimes/${rt1.runtimeId}`, { method: 'DELETE' })

    const rt2 = await createNativeRuntime()
    const resumedA = await api.request<SmokeSessionResponse>(
      `/v1/runtimes/${rt2.runtimeId}/sessions/${encodeURIComponent(sessionAId)}/resume`,
      { method: 'POST', body: {} },
    )
    if (
      resumedA.presetId !== 'askai-desktop-native'
      || !resumedA.capabilityTools.some((t) => t.startsWith('mcp__chrome-devtools-mcp__'))
    ) {
      throw new Error(`Resumed native session lost capabilities: ${JSON.stringify(resumedA)}`)
    }
    await api.request(`/v1/runtimes/${rt2.runtimeId}`, { method: 'DELETE' })
  } finally {
    await cdpServer.close().catch(() => undefined)
    embeddedBrowser.destroy()
    if (!window.isDestroyed()) window.destroy()
    await new Promise<void>((resolve) => httpServer.close(() => resolve()))
  }
}
