import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { DesktopCodeRuntime } from './desktop_code_runtime'

function fixture() {
  let creates = 0
  let resumes = 0
  let generation = 1
  let sessionLive = false
  const requests: string[] = []
  const binding = {
    runtime_id: 'previous-process', profile_version: 'rp-a', model_instance_id: 'model-a',
    conversation_id: 'conversation-a', kernel_session_id: 'session-a',
    dsh_workspace_id: 'workspace-a', preset_id: 'code', source_workspace_id: 'workspace-a',
  }
  const runtime = new DesktopCodeRuntime(
    { start: async () => ({ phase: 'ready' }), connection: () => ({ generation }) } as any,
    { prepare: async () => ({ profile_version: 'rp-a', model_instance_id: 'model-a', model_profile: { gatewayUrl: 'http://local', accessToken: 'lease' } }) } as any,
    { get: async () => 'device' } as any,
    { request: async (path: string) => {
      requests.push(path)
      if (path.startsWith('/v1/runtimes?')) return { runtime: null }
      if (path === '/v1/runtimes') {
        const id = ++creates
        await delay(20)
        return { runtimeId: `runtime-${id}`, profileVersion: 'rp-a' }
      }
      if (path.endsWith('/resume')) {
        resumes++
        await delay(10)
        sessionLive = true
        return { sessionId: 'session-a', workspaceId: 'workspace-a', presetId: 'code' }
      }
      if (path.endsWith('/sessions/session-a')) {
        if (!sessionLive) throw new Error('session is not live: session-a')
        return { sessionId: 'session-a', workspaceId: 'workspace-a', presetId: 'code' }
      }
      if (path.endsWith('/workspaces')) return { workspaces: [{ workspaceId: 'workspace-a', status: 'missing-dir', sessionIds: [] }] }
      throw new Error(path)
    } } as any,
    { resolve: async () => ({ ...binding }), rebindRuntime: async () => {} } as any,
  )
  return { runtime, requests, counts: () => ({ creates, resumes }), restart: () => generation++ }
}

test('concurrent project lists acquire one runtime per host generation', async () => {
  const f = fixture()
  await Promise.all(Array.from({ length: 8 }, () => f.runtime.listWorkspaces('model-a')))
  assert.equal(f.counts().creates, 1)
  f.restart()
  await Promise.all([f.runtime.listWorkspaces('model-a'), f.runtime.listWorkspaces('model-a')])
  assert.equal(f.counts().creates, 2)
})

test('concurrent attaches share session recovery, including failures, and allow retry', async () => {
  const f = fixture()
  const first = await Promise.allSettled(Array.from({ length: 5 }, () => f.runtime.attachConversation('conversation-a')))
  assert.ok(first.every(result => result.status === 'rejected'))
  assert.equal(f.counts().resumes, 1)
  await assert.rejects(f.runtime.attachConversation('conversation-a'), /Workspace/)
  assert.equal(f.counts().resumes, 1)
})

test('ten history metadata lookups do not start, resume or query an execution host', async () => {
  const f = fixture()
  const presets = await Promise.all(Array.from({ length: 10 }, (_, index) => f.runtime.historyPreset(String(index))))
  assert.ok(presets.every(p => p === 'code'))
  assert.deepEqual(f.requests, [])
  assert.deepEqual(f.counts(), { creates: 0, resumes: 0 })
})
