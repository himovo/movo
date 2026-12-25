import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { CuaPermissionService } from './cua_permission_service'
import { DesktopNativeRuntime } from './desktop_native_runtime'
import { SessionSandboxRegistry } from './session_sandbox_dir'

test('DesktopNativeRuntime creates workspace-free native sessions, binds sandboxes, and triggers browser pane on MCP tool calls', async () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'movo-native-session-test-'))
  const workspaceRoot = join(tempRoot, 'storage')
  const actualWorkspace = join(workspaceRoot, 'profile', 'session')
  mkdirSync(actualWorkspace, { recursive: true })
  const requests: Array<{ path: string; method?: string; body?: any }> = []
  const openedPanes: Array<{ kernelSessionId: string; conversationId?: string }> = []
  const boundAliases: Array<{ conversationId: string; kernelSessionId: string }> = []

  const fakeApi = {
    request: async (path: string, options: { method?: string; body?: any } = {}) => {
      requests.push({ path, method: options.method ?? 'GET', body: options.body })
      if (path.endsWith('/sessions') && options.method === 'POST') {
        return {
          sessionId: options.body.sessionId,
          presetId: 'askai-desktop-native',
          workspaceId: null,
          workingDirectory: actualWorkspace,
        }
      }
      if (path.includes('/events?after=')) {
        return { events: [{ cursor: 2 }] }
      }
      if (path.endsWith('/send')) {
        return { accepted: true, messageId: 'm-1' }
      }
      if (path.endsWith('/cua/status')) {
        return {
          supported: true,
          platform: 'darwin',
          provider: 'dsh-cua',
          ptcPersistent: true,
          systemStatus: { accessibility: 'granted', screenRecording: 'granted' },
          applications: { allowedApps: [], blockedApps: [], durable: true },
          applicationIcons: {},
        }
      }
      return {}
    },
    streamNdjson: async (_path: string, listener: (evt: any) => void) => {
      listener({
        cursor: 3,
        nativeType: 'tool/code-dispatch-start',
        time: Date.now(),
        data: {
          subCallId: 'sub-1',
          parentCallId: 'run-1',
          rootCallId: 'run-1',
          name: 'mcp__chrome-devtools-mcp__navigate_page',
          arguments: { url: 'https://example.com' },
        },
      })
      listener({
        cursor: 4,
        nativeType: 'tool/code-dispatch',
        time: Date.now(),
        data: { name: 'mcp__chrome-devtools-mcp__navigate_page', subCallId: 'sub-1', isError: false },
      })
      listener({
        cursor: 5,
        nativeType: 'turn/end',
        time: Date.now(),
        data: { reason: 'stop' },
      })
    },
  } as any

  const fakePool = {
    clear: () => {},
    ensureRuntime: async () => ({
      generation: 1,
      runtimeId: 'rt-native-1',
      profile: {
        profile_version: 'pv-1',
        model_instance_id: 'model-1',
        model_profile: {
          gatewayUrl: 'http://127.0.0.1:8000/model',
          accessToken: 'tok-m',
          toolProfile: { accessToken: 'tok-t' },
          skillProfile: { skills: [{ source_id: 'personal' }] },
        },
      },
    }),
    refreshCredentials: async () => {},
  } as any

  const fakeProfiles = {
    prepare: async () => ({
      profile_version: 'pv-1',
      model_instance_id: 'model-1',
      model_profile: { gatewayUrl: 'http://127.0.0.1:8000/model', accessToken: 'tok-m' },
    }),
  } as any

  const fakeNativeBindings = {
    commit: async () => ({ conversation_id: 'conv-native-99', binding_id: 'bind-99' }),
    resolve: async () => null,
  } as any

  try {
    const sandboxes = new SessionSandboxRegistry(tempRoot, workspaceRoot)
    const runtime = new DesktopNativeRuntime(
      fakePool,
      fakeProfiles,
      fakeApi,
      sandboxes,
      fakeNativeBindings,
      undefined,
      () => 'Asia/Shanghai',
      (kernelSessionId, conversationId) => { openedPanes.push({ kernelSessionId, conversationId }); return true },
      (conversationId, kernelSessionId) => boundAliases.push({ conversationId, kernelSessionId }),
    )

    const created = await runtime.createSession('draft123', 'Check XHS', 'model-1', 'ask')
    assert.equal(created.preset_id, 'askai-desktop-native')
    assert.equal(created.kernel_session_id, 'dsh-native-draft123')
    assert.equal(created.conversation_id, 'conv-native-99')
    assert.equal(created.sandbox_dir, realpathSync(actualWorkspace))
    assert.equal(sandboxes.downloadsDir(created.conversation_id), join(realpathSync(actualWorkspace), 'downloads'))
    assert.equal(boundAliases.length, 1)

    const sessionPost = requests.find((r) => r.path === '/v1/runtimes/rt-native-1/sessions')
    assert.ok(sessionPost)
    assert.equal(sessionPost.body.presetId, 'askai-desktop-native')
    assert.equal(sessionPost.body.workspaceId, undefined)

    const projectedEvents: any[] = []
    const stopReplay = runtime.subscribe('dsh-native-draft123', -1, (evt) => projectedEvents.push(evt))
    stopReplay()
    assert.equal(openedPanes.length, 0, 'replayed history must not open a browser pane')
    await assert.rejects(runtime.send('dsh-native-draft123', 'Test', 'ask', 'missing'), /skill_unavailable/)
    assert.equal(requests.some(r => r.path.endsWith('/send')), false)
    await runtime.send('dsh-native-draft123', 'Open the page', 'ask', 'personal')
    assert.equal(requests.find(r => r.path.endsWith('/send'))?.body.turnContext.selected_skill_id, 'personal')
    const stop = runtime.subscribe('dsh-native-draft123', 2, (evt) => projectedEvents.push(evt))
    stop()

    assert.equal(openedPanes.length, 1)
    assert.equal(openedPanes[0]?.conversationId, 'conv-native-99')
    assert.ok(projectedEvents.some((e) => e.item_kind === 'tool' && e.payload.code_dispatch === true))

    const cua = new CuaPermissionService(fakeApi, () => runtime.ensureRuntimeId(), () => 'zh')
    if (process.platform === 'darwin' || process.platform === 'win32') {
      const status = await cua.getStatus()
      assert.equal(status.ptcPersistent, true)
    }
  } finally {
    rmSync(tempRoot, { recursive: true, force: true })
  }
})
