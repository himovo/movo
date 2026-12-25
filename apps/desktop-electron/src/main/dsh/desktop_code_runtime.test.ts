import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import test from 'node:test'

import { DesktopCodeRuntime } from './desktop_code_runtime'

test('desktop Code runtime resolves model profile in main process and creates immutable native session', async () => {
  const requests: Array<{ path: string; options?: any }> = []
  const launcher = {
    start: async () => ({ phase: 'ready' }),
    connection: () => ({ generation: 3, baseUrl: 'http://127.0.0.1:1', authToken: 'secret' }),
  }
  const profiles = {
    prepare: async (_modelId?: string, _profileVersion?: string, localWorkspace?: boolean) => {
      assert.equal(localWorkspace, true)
      return {
      profile_version: 'rp-a', model_instance_id: 'model-a',
      model_profile: { modelName: 'deepseek', accessToken: 'leased-secret' },
      }
    },
  }
  const api = {
    request: async (path: string, options?: any) => {
      requests.push({ path, options })
      if (path.startsWith('/v1/runtimes?')) return { runtime: null }
      if (path === '/v1/runtimes') return { runtimeId: 'runtime-a', profileVersion: 'rp-a' }
      if (path.endsWith('/sessions')) {
        return { sessionId: options.body.sessionId, workspaceId: options.body.workspaceId, presetId: 'code' }
      }
      throw new Error(`unexpected request ${path}`)
    },
  }
  const runtime = new DesktopCodeRuntime(
    launcher as any, profiles as any, { get: async () => 'device-a' } as any, api as any,
  )
  const session = await runtime.createSession('workspace-a', 'model-a')
  assert.equal(session.preset_id, 'code')
  assert.equal(session.dsh_workspace_id, 'workspace-a')
  const createRuntime = requests.find(item => item.path === '/v1/runtimes')
  assert.equal(createRuntime?.options.body.modelProfile.accessToken, 'leased-secret')
  const createSession = requests.find(item => item.path.endsWith('/sessions'))
  assert.deepEqual(Object.keys(createSession?.options.body).sort(), ['approvalPolicy', 'approvalReviewer', 'permissionPreset', 'presetId', 'sessionId', 'workspaceId'])
  assert.equal(createSession?.options.body.approvalPolicy, 'ask')
})

test('desktop Code questions stay bound to the active DSH session', async () => {
  const calls: Array<{ path: string; options?: any }> = []
  const api = { request: async (path: string, options?: any) => {
    calls.push({ path, options })
    if (path.startsWith('/v1/runtimes?')) return { runtime: null }
    if (path === '/v1/runtimes') return { runtimeId: 'runtime-a', profileVersion: 'rp-a' }
    if (path.endsWith('/sessions')) return { sessionId: options.body.sessionId, workspaceId: 'workspace-a', presetId: 'code' }
    if (path.endsWith('/questions')) return { questions: [{ id: 'call-a', questions: [{ id: 'q', question: 'Which?' }] }] }
    if (path.endsWith('/questions/call-a/answer')) return { answered: true, questions: [{ id: 'q', question: 'Which?' }], answers: [{ id: 'q', selected: [], custom: 'A' }] }
    throw new Error(path)
  } }
  const runtime = new DesktopCodeRuntime(
    { start: async () => ({ phase: 'ready' }), connection: () => ({ generation: 1, baseUrl: '', authToken: '' }) } as any,
    { prepare: async () => ({ profile_version: 'rp-a', model_instance_id: 'm', model_profile: {} }) } as any,
    { get: async () => 'device' } as any, api as any,
  )
  const session = await runtime.createSession('workspace-a', 'm')
  assert.equal((await runtime.pendingQuestions(session.kernel_session_id)).length, 1)
  assert.deepEqual(await runtime.answerQuestion(session.kernel_session_id, 'call-a', [{ id: 'q', selected: [], custom: 'A' }]), { answered: true })
  assert.ok(calls.some(call => call.path === `/v1/runtimes/runtime-a/sessions/${session.kernel_session_id}/questions`))
  assert.ok(calls.some(call => call.path.endsWith('/questions/call-a/answer') && call.options.body.answers[0].custom === 'A'))
  await assert.rejects(runtime.pendingQuestions('another-session'))
})

test('desktop Code runtime invalidates cached runtime when Host generation changes and skips redundant profile fetches on listWorkspaces', async () => {
  let generation = 1
  let created = 0
  let prepareCalls = 0
  const api = {
    request: async (path: string, options?: any) => {
      if (path.startsWith('/v1/runtimes?')) return { runtime: null }
      if (path === '/v1/runtimes') return { runtimeId: `runtime-${++created}`, profileVersion: 'rp-a' }
      if (path.endsWith('/workspaces')) return options?.method === 'POST'
        ? { workspaceId: 'w', title: 'p', path: '/p', status: 'ok', sessionIds: [], createdAt: '', updatedAt: '' }
        : { workspaces: [] }
      throw new Error(path)
    },
  }
  const runtime = new DesktopCodeRuntime(
    { start: async () => ({ phase: 'ready' }), connection: () => ({ generation, baseUrl: '', authToken: '' }) } as any,
    { prepare: async () => {
      prepareCalls += 1
      return { profile_version: 'rp-a', model_instance_id: 'm', model_profile: {} }
    } } as any,
    { get: async () => 'device' } as any, api as any,
  )
  await Promise.all([runtime.listWorkspaces(), runtime.listWorkspaces()])
  await runtime.listWorkspaces()
  assert.equal(prepareCalls, 1)
  generation = 2
  await runtime.listWorkspaces()
  assert.equal(created, 2)
  assert.equal(prepareCalls, 2)
})

test('desktop Workspace list hides managed worktrees from project recommendations', async () => {
  const api = { request: async (path: string) => {
    if (path.startsWith('/v1/runtimes?')) return { runtime: null }
    if (path === '/v1/runtimes') return { runtimeId: 'runtime-a', profileVersion: 'rp-a' }
    if (path.endsWith('/workspaces')) return { workspaces: [
      { workspaceId: 'source', title: 'scheduled-crawler', path: '/projects/scheduled-crawler', status: 'ok', sessionIds: [], createdAt: '', updatedAt: '' },
      { workspaceId: 'generated', title: 'scheduled-crawler · draft-id', path: '/managed/worktrees/draft-id', status: 'ok', sessionIds: [], createdAt: '', updatedAt: '' },
    ] }
    throw new Error(path)
  } }
  const runtime = new DesktopCodeRuntime(
    { start: async () => ({ phase: 'ready' }), connection: () => ({ generation: 1, baseUrl: '', authToken: '' }) } as any,
    { prepare: async () => ({ profile_version: 'rp-a', model_instance_id: 'm', model_profile: {} }) } as any,
    { get: async () => 'device' } as any, api as any, undefined,
    { managesPath: (path: string) => path.startsWith('/managed/worktrees/') } as any,
  )
  assert.deepEqual((await runtime.listWorkspaces()).map(item => item.workspace_id), ['source'])
})

test('desktop refreshes leased credentials before every native Code turn', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'code-send-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const requests: Array<{ path: string; options?: any }> = []
  let lease = 0
  const api = {
    request: async (path: string, options?: any) => {
      requests.push({ path, options })
      if (path.startsWith('/v1/runtimes?')) return { runtime: null }
      if (path === '/v1/runtimes') return { runtimeId: 'runtime-a', profileVersion: 'rp-a' }
      if (path.endsWith('/sessions')) return {
        sessionId: options.body.sessionId, workspaceId: options.body.workspaceId, presetId: 'code',
      }
      if (path.endsWith('/model-credential') || path.endsWith('/tool-credential')) return { refreshed: true }
      if (path.includes('/events?after=')) return { events: [] }
      if (path.endsWith('/workspaces')) return { workspaces: [{ workspaceId: 'workspace-a', status: 'ok', path: root }] }
      if (path.endsWith('/send')) return { accepted: true, messageId: 'message-a' }
      throw new Error(path)
    },
  }
  const runtime = new DesktopCodeRuntime(
    { start: async () => ({ phase: 'ready' }), connection: () => ({ generation: 1, baseUrl: '', authToken: '' }) } as any,
    { prepare: async () => {
      lease += 1
      return {
        profile_version: 'rp-a', model_instance_id: 'm',
        model_profile: {
          gatewayUrl: 'https://askai/model', accessToken: `model-${lease}`,
          skillProfile: { skills: [{ source_id: 'selected-skill-a' }] },
          toolProfile: { accessToken: `tools-${lease}` },
        },
      }
    } } as any,
    { get: async () => 'device' } as any, api as any, undefined, undefined, () => 'Asia/Shanghai',
  )
  const session = await runtime.createSession('workspace-a', 'model-a', 'draft-a')
  await runtime.send(session.kernel_session_id, 'Fix the test', 'full', 'selected-skill-a')
  const modelRefresh = requests.find(item => item.path.endsWith('/model-credential'))
  const toolRefresh = requests.find(item => item.path.endsWith('/tool-credential'))
  const sent = requests.find(item => item.path.endsWith('/send'))
  assert.equal(modelRefresh?.options.body.accessToken, 'model-2')
  assert.equal(toolRefresh?.options.body.accessToken, 'tools-2')
  assert.equal(sent?.options.body.mode, 'prompt')
  assert.deepEqual(sent?.options.body.turnContext, { selected_skill_id: 'selected-skill-a' })
  assert.equal(sent?.options.body.permissionPreset, 'danger-full-access')
  assert.equal(sent?.options.body.approvalPolicy, 'never')
  assert.equal(sent?.options.body.temporalContext.user_timezone, 'Asia/Shanghai')
  assert.deepEqual(sent?.options.body.content, [{ type: 'text', data: { text: 'Fix the test' } }])
  await runtime.send(session.kernel_session_id, '', 'full', undefined, [
    { name: 'report.txt', mediaType: 'text/plain', data: Buffer.from('report') },
    { name: 'image.png', mediaType: 'image/png', data: Buffer.from('image') },
  ])
  const sends = requests.filter(item => item.path.endsWith('/send')).length
  await assert.rejects(runtime.send(session.kernel_session_id, 'Test', 'ask', 'missing'), /skill_unavailable/)
  assert.equal(requests.filter(item => item.path.endsWith('/send')).length, sends)
  const content = requests.filter(item => item.path.endsWith('/send')).at(-1)?.options.body.content
  const record = JSON.parse(content[0].data.text.split('\n').find((line: string) => line.startsWith('{')))
  assert.equal(await readFile(record.path, 'utf8'), 'report')
  assert.equal(content[1].type, 'image')
  assert.equal(content[1].data.data, Buffer.from('image').toString('base64'))
})

test('desktop renews credentials during an active Code turn and stops on account change', async () => {
  const tokens: string[] = []
  const toolTokens: string[] = []
  let issued = 0
  const api = { request: async (path: string, options?: any) => {
    if (path.startsWith('/v1/runtimes?')) return { runtime: null }
    if (path === '/v1/runtimes') return { runtimeId: 'runtime-a', profileVersion: 'rp-a' }
    if (path.endsWith('/sessions')) return { sessionId: options.body.sessionId, workspaceId: 'workspace-a', presetId: 'code' }
    if (path.endsWith('/model-credential')) { tokens.push(options.body.accessToken); return { refreshed: true } }
    if (path.endsWith('/tool-credential')) { toolTokens.push(options.body.accessToken); return { refreshed: true } }
    if (path.includes('/events?after=')) return { events: [] }
    if (path.endsWith('/send')) return { accepted: true, messageId: 'message-a' }
    throw new Error(path)
  } }
  const runtime = new DesktopCodeRuntime(
    { start: async () => ({ phase: 'ready' }), connection: () => ({ generation: 1, baseUrl: '', authToken: '' }) } as any,
    { prepare: async () => ({
      profile_version: 'rp-a', model_instance_id: 'm',
      model_profile: {
        gatewayUrl: 'https://askai/model', accessToken: `token-${++issued}`,
        toolProfile: { accessToken: `tool-${issued}` },
      },
    }) } as any,
    { get: async () => 'device' } as any, api as any,
    undefined, undefined, () => 'Asia/Shanghai', undefined, 15,
  )
  const session = await runtime.createSession('workspace-a', 'm')
  await runtime.send(session.kernel_session_id, 'Continue the project')
  for (let attempt = 0; attempt < 40 && tokens.length < 2; attempt += 1) {
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.ok(tokens.length >= 2)
  assert.notEqual(tokens[0], tokens[1])
  assert.deepEqual(toolTokens, tokens.map(token => token.replace('token-', 'tool-')))
  runtime.clearAccountState()
  const stoppedAt = tokens.length
  await new Promise(resolve => setTimeout(resolve, 40))
  assert.equal(tokens.length, stoppedAt)
})

test('desktop restart resumes the persisted DSH Session and atomically rebinds Runtime identity', async () => {
  const calls: string[] = []
  const binding = {
    runtime_id: 'runtime-old', kernel_session_id: 'session-a', dsh_workspace_id: 'workspace-a',
    preset_id: 'code' as const, profile_version: 'rp-a', model_instance_id: 'model-a',
    conversation_id: 'conversation-a', binding_id: 'binding-a', source_workspace_id: 'workspace-a', worktree: false,
  }
  const api = {
    request: async (path: string) => {
      calls.push(path)
      if (path.startsWith('/v1/runtimes?')) return { runtime: null }
      if (path === '/v1/runtimes') return { runtimeId: 'runtime-new', profileVersion: 'rp-a' }
      if (path.endsWith('/sessions/session-a')) throw new Error('session is not live: session-a')
      if (path.endsWith('/resume')) return { sessionId: 'session-a', workspaceId: 'workspace-a', presetId: 'code' }
      if (path.endsWith('/workspaces')) return { workspaces: [{ workspaceId: 'workspace-a', status: 'ok' }] }
      throw new Error(path)
    },
  }
  let rebound: any = null
  const runtime = new DesktopCodeRuntime(
    { start: async () => ({ phase: 'ready' }), connection: () => ({ generation: 1, baseUrl: '', authToken: '' }) } as any,
    { prepare: async () => ({ profile_version: 'rp-a', model_instance_id: 'model-a', model_profile: {} }) } as any,
    { get: async () => 'device-a' } as any, api as any,
    { resolve: async () => ({ ...binding }), rebindRuntime: async (...args: any[]) => { rebound = args } } as any,
  )
  const attached = await runtime.attachConversation('conversation-a')
  assert.equal(attached?.runtime_id, 'runtime-new')
  assert.ok(calls.some(path => path.endsWith('/sessions/session-a/resume')))
  assert.deepEqual(rebound, ['conversation-a', 'runtime-new', 'rp-a'])
})

test('desktop cancellation keeps the Runtime when the official DSH turn settles', async () => {
  let restartCount = 0
  const api = { request: async (path: string, options?: any) => {
    if (path.startsWith('/v1/runtimes?')) return { runtime: null }
    if (path === '/v1/runtimes') return { runtimeId: 'runtime-a', profileVersion: 'rp-a' }
    if (path.endsWith('/sessions')) return { sessionId: options.body.sessionId, workspaceId: 'workspace-a', presetId: 'code' }
    if (path.endsWith('/cancel')) return { accepted: true, jobsPending: false, turnPending: false }
    throw new Error(path)
  } }
  const runtime = new DesktopCodeRuntime(
    { start: async () => ({ phase: 'ready' }), restart: async () => { restartCount += 1 }, connection: () => ({ generation: 1, baseUrl: '', authToken: '' }) } as any,
    { prepare: async () => ({ profile_version: 'rp-a', model_instance_id: 'm', model_profile: {} }) } as any,
    { get: async () => 'device' } as any, api as any,
  )
  const session = await runtime.createSession('workspace-a', 'm', 'settled')
  assert.deepEqual(await runtime.cancel(session.kernel_session_id), {
    accepted: true, jobs_pending: false, turn_pending: false, runtime_recovered: false,
  })
  assert.equal(restartCount, 0)
})

test('desktop cancellation restarts and resumes Sessions when a DSH turn ignores cancellation', async () => {
  let generation = 1
  let restartCount = 0
  let runtimeCount = 0
  const calls: string[] = []
  const api = { request: async (path: string, options?: any) => {
    calls.push(path)
    if (path.startsWith('/v1/runtimes?')) return { runtime: null }
    if (path === '/v1/runtimes') return { runtimeId: `runtime-${++runtimeCount}`, profileVersion: 'rp-a' }
    if (path.endsWith('/sessions')) return { sessionId: options.body.sessionId, workspaceId: 'workspace-a', presetId: 'code' }
    if (path.endsWith('/cancel')) return { accepted: true, jobsPending: false, turnPending: true }
    if (path.endsWith('/resume')) return { sessionId: 'dsh-code-stuck', workspaceId: 'workspace-a', presetId: 'code' }
    throw new Error(path)
  } }
  const runtime = new DesktopCodeRuntime(
    {
      start: async () => ({ phase: 'ready' }),
      restart: async () => { restartCount += 1; generation += 1 },
      connection: () => ({ generation, baseUrl: '', authToken: '' }),
    } as any,
    { prepare: async () => ({ profile_version: 'rp-a', model_instance_id: 'm', model_profile: {} }) } as any,
    { get: async () => 'device' } as any, api as any,
  )
  const session = await runtime.createSession('workspace-a', 'm', 'stuck')
  assert.deepEqual(await runtime.cancel(session.kernel_session_id), {
    accepted: true, jobs_pending: false, turn_pending: false, runtime_recovered: true,
  })
  assert.equal(restartCount, 1)
  assert.ok(calls.some(path => path === '/v1/runtimes/runtime-2/sessions/dsh-code-stuck/resume'))
})

test('desktop refuses to resume a Code task when its original Workspace is missing', async () => {
  const binding = {
    runtime_id: 'runtime-a', kernel_session_id: 'session-a', dsh_workspace_id: 'workspace-a',
    preset_id: 'code' as const, profile_version: 'rp-a', model_instance_id: 'model-a',
    conversation_id: 'conversation-a', binding_id: 'binding-a', source_workspace_id: 'workspace-a', worktree: false,
  }
  const api = { request: async (path: string) => {
    if (path.startsWith('/v1/runtimes?')) return { runtime: { runtimeId: 'runtime-a', profileVersion: 'rp-a' } }
    if (path.endsWith('/sessions/session-a')) return { sessionId: 'session-a', workspaceId: 'workspace-a', presetId: 'code' }
    if (path.endsWith('/workspaces')) return { workspaces: [{ workspaceId: 'workspace-a', status: 'missing-dir' }] }
    throw new Error(path)
  } }
  const runtime = new DesktopCodeRuntime(
    { start: async () => ({ phase: 'ready' }), connection: () => ({ generation: 1, baseUrl: '', authToken: '' }) } as any,
    { prepare: async () => ({ profile_version: 'rp-a', model_instance_id: 'model-a', model_profile: {} }) } as any,
    { get: async () => 'device-a' } as any, api as any,
    { resolve: async () => ({ ...binding }) } as any,
  )
  await assert.rejects(runtime.attachConversation('conversation-a'), /Workspace is unavailable or missing/)
})

test('desktop blocks an incompatible historical Runtime Profile before touching DSH Session state', async () => {
  const calls: string[] = []
  const runtime = new DesktopCodeRuntime(
    { start: async () => ({ phase: 'ready' }), connection: () => ({ generation: 1, baseUrl: '', authToken: '' }) } as any,
    { prepare: async () => ({ profile_version: 'rp-new', model_instance_id: 'model-a', model_profile: {} }) } as any,
    { get: async () => 'device-a' } as any,
    { request: async (path: string) => {
      calls.push(path)
      if (path.startsWith('/v1/runtimes?')) return { runtime: { runtimeId: 'runtime-new', profileVersion: 'rp-new' } }
      throw new Error(path)
    } } as any,
    { resolve: async () => ({
      runtime_id: 'runtime-old', kernel_session_id: 'session-a', dsh_workspace_id: 'workspace-a',
      preset_id: 'code', profile_version: 'rp-old', model_instance_id: 'model-a',
      conversation_id: 'conversation-a', binding_id: 'binding-a', source_workspace_id: 'workspace-a', worktree: false,
    }) } as any,
  )
  await assert.rejects(runtime.attachConversation('conversation-a'), /Profile is no longer compatible/)
  assert.ok(calls.every(path => !path.includes('/sessions/')))
})

test('desktop requests the bound historical Runtime Profile when attaching a conversation', async () => {
  const requested: Array<[string | undefined, string | undefined]> = []
  const binding = {
    runtime_id: 'runtime-old', kernel_session_id: 'session-a', dsh_workspace_id: 'workspace-a',
    preset_id: 'code' as const, profile_version: 'rp-old', model_instance_id: 'model-a',
    conversation_id: 'conversation-a', binding_id: 'binding-a', source_workspace_id: 'workspace-a', worktree: false,
  }
  const runtime = new DesktopCodeRuntime(
    { start: async () => ({ phase: 'ready' }), connection: () => ({ generation: 1, baseUrl: '', authToken: '' }) } as any,
    { prepare: async (modelId?: string, profileVersion?: string) => {
      requested.push([modelId, profileVersion])
      return { profile_version: 'rp-old', model_instance_id: 'model-a', model_profile: {} }
    } } as any,
    { get: async () => 'device-a' } as any,
    { request: async (path: string) => {
      if (path.startsWith('/v1/runtimes?')) return { runtime: { runtimeId: 'runtime-old', profileVersion: 'rp-old' } }
      if (path.endsWith('/sessions/session-a')) return { sessionId: 'session-a', workspaceId: 'workspace-a', presetId: 'code' }
      if (path.endsWith('/workspaces')) return { workspaces: [{ workspaceId: 'workspace-a', status: 'ok', path: 'C:/workspace' }] }
      throw new Error(path)
    } } as any,
    { resolve: async () => ({ ...binding }) } as any,
  )
  await runtime.attachConversation('conversation-a')
  assert.deepEqual(requested, [['model-a', 'rp-old']])
})

test('desktop denies a previous account session after account state is cleared', async () => {
  const binding = {
    runtime_id: 'runtime-a', kernel_session_id: 'session-a', dsh_workspace_id: 'workspace-a',
    preset_id: 'code' as const, profile_version: 'rp-a', model_instance_id: 'model-a',
    conversation_id: 'conversation-a', binding_id: 'binding-a', source_workspace_id: 'workspace-a', worktree: false,
  }
  let allowed = true
  const runtime = new DesktopCodeRuntime(
    { start: async () => ({ phase: 'ready' }), connection: () => ({ generation: 1, baseUrl: '', authToken: '' }) } as any,
    { prepare: async () => ({ profile_version: 'rp-a', model_instance_id: 'model-a', model_profile: {} }) } as any,
    { get: async () => 'device-a' } as any,
    { request: async (path: string) => {
      if (path.startsWith('/v1/runtimes?')) return { runtime: { runtimeId: 'runtime-a', profileVersion: 'rp-a' } }
      if (path.endsWith('/sessions/session-a')) return { sessionId: 'session-a', workspaceId: 'workspace-a', presetId: 'code' }
      if (path.endsWith('/workspaces')) return { workspaces: [{ workspaceId: 'workspace-a', status: 'ok', path: '/workspace-a' }] }
      throw new Error(path)
    } } as any,
    { resolve: async () => binding, assertSessionOwner: async () => {
      if (!allowed) throw new Error('current account does not own this session')
    } } as any,
  )
  await runtime.attachConversation('conversation-a')
  assert.equal(await runtime.workspaceRoot('session-a'), '/workspace-a')
  allowed = false
  await assert.rejects(runtime.workspaceRoot('session-a'), /does not own/)
  runtime.clearAccountState()
  await assert.rejects(runtime.workspaceRoot('session-a'), /not attached/)
})

test('unusable Git metadata does not block an ordinary directory Code conversation', async () => {
  const { GitBranchService } = await import('./git_branch_service')
  let committed: any
  const runtime = new DesktopCodeRuntime({
    start: async () => ({ phase: 'ready' }),
    connection: () => ({ generation: 1 }),
  } as any, { prepare: async () => ({ profile_version: 'rp', model_instance_id: 'model', model_profile: {} }) } as any,
  { get: async () => 'device' } as any, { request: async (path: string, options?: any) => {
    if (path.startsWith('/v1/runtimes?')) return { runtime: null }
    if (path === '/v1/runtimes') return { runtimeId: 'runtime', profileVersion: 'rp' }
    if (path.endsWith('/workspaces')) return { workspaces: [{ workspaceId: 'workspace', status: 'ok', path: '/fixture' }] }
    if (path.endsWith('/sessions')) return { ...options.body }
    throw new Error(path)
  } } as any, { commit: async (session: any) => { committed = session; return { conversation_id: 'conversation' } } } as any)
  ;(runtime as any).gitBranches = new GitBranchService(async () => 'HEAD\r\n')
  const result = await runtime.createSession('workspace', 'model', 'invalid-head')
  assert.equal(result.conversation_id, 'conversation')
  assert.equal(committed.base_commit, undefined)
  assert.equal(committed.git_branch, undefined)
  assert.equal(committed.worktree, false)
})
