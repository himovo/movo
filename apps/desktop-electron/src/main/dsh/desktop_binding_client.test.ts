import assert from 'node:assert/strict'
import test from 'node:test'

import { DesktopBindingClient, DesktopPolicyDeniedError } from './desktop_binding_client'

const settings = {
  get: () => ({ backend_url: 'http://askai.test', auth_token: 'token-a' }),
}
const identity = { get: async () => 'device-a' }

test('desktop binding sends only the strict ASKAI commit contract', async () => {
  let sent: Record<string, unknown> = {}
  const client = new DesktopBindingClient(settings as any, identity as any, async (_input, init) => {
    sent = JSON.parse(String(init?.body))
    return new Response(JSON.stringify({
      code: 0, data: { conversation_id: 'conversation-a', binding_id: 'binding-a' },
    }), { status: 200, headers: { 'content-type': 'application/json' } })
  })
  await client.commit({
    runtime_id: 'runtime-a', kernel_session_id: 'session-a', dsh_workspace_id: 'workspace-a',
    profile_version: 'profile-a', model_instance_id: 'model-a', source_workspace_id: 'source-a',
    worktree: true, git_branch: 'askai/task-a', base_commit: 'a'.repeat(40),
    // A runtime-only field can be present on the source object, but must never cross this boundary.
    preset_id: 'code',
  } as any, 'Fix the tests')
  assert.deepEqual(Object.keys(sent).sort(), [
    'base_commit', 'device_id', 'dsh_workspace_id', 'git_branch', 'kernel_session_id',
    'model_instance_id', 'profile_version', 'runtime_id', 'source_workspace_id', 'title', 'worktree',
  ])
  assert.equal(sent.preset_id, undefined)
})

test('desktop binding renders FastAPI validation details as an actionable IPC error', async () => {
  const client = new DesktopBindingClient(settings as any, identity as any, async () =>
    new Response(JSON.stringify({
      detail: [{ type: 'extra_forbidden', loc: ['body', 'preset_id'], msg: 'Extra inputs are not permitted' }],
    }), { status: 422, headers: { 'content-type': 'application/json' } }),
  )
  await assert.rejects(client.commit({
    runtime_id: 'runtime-a', kernel_session_id: 'session-a', dsh_workspace_id: 'workspace-a',
    profile_version: 'profile-a', model_instance_id: 'model-a', source_workspace_id: 'source-a',
    worktree: false,
  }, 'Task'), /preset_id: Extra inputs are not permitted/)
})

test('desktop binding preserves the machine-readable position-role denial', async () => {
  const client = new DesktopBindingClient(settings as any, identity as any, async () =>
    new Response(JSON.stringify({
      detail: { code: 'position_role_denied', message: '当前岗位未开通代码生成能力，本次任务未执行' },
    }), { status: 403, headers: { 'content-type': 'application/json' } }),
  )

  await assert.rejects(
    client.startTurn('session-a', 'message-a', 'edit source'),
    error => error instanceof DesktopPolicyDeniedError,
  )
})

test('desktop binding can idempotently converge a stale server turn after native cancellation', async () => {
  let requestUrl = ''
  let sent: Record<string, unknown> = {}
  const client = new DesktopBindingClient(settings as any, identity as any, async (input, init) => {
    requestUrl = String(input)
    sent = JSON.parse(String(init?.body))
    return new Response(JSON.stringify({ code: 0, data: { cancelled: true } }), {
      status: 200, headers: { 'content-type': 'application/json' },
    })
  })
  await client.cancelTurn('session/a', 'user_cancelled')
  assert.equal(requestUrl, 'http://askai.test/api/desktop/dsh/sessions/session%2Fa/turns/cancel')
  assert.deepEqual(sent, { device_id: 'device-a', reason: 'user_cancelled' })
})

test('desktop project file access checks the current account and device binding', async () => {
  let currentSession = 'session-a'
  const client = new DesktopBindingClient(settings as any, identity as any, async input => {
    assert.match(String(input), /device_id=device-a/)
    return new Response(JSON.stringify({ code: 0, data: { kernel_session_id: currentSession } }), {
      status: 200, headers: { 'content-type': 'application/json' },
    })
  })
  await client.assertSessionOwner('conversation-a', 'session-a')
  currentSession = 'session-b'
  await assert.rejects(client.assertSessionOwner('conversation-a', 'session-a'), /not available to the current desktop user/)
})

test('binding endpoints time out stalled bodies and allow a later retry', async () => {
  const { createServer } = await import('node:http')
  let stall = true
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    if (stall) { res.write('{'); return }
    res.end(JSON.stringify({ code: 0, data: null }))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address() as { port: number }
  const localSettings = { get: () => ({ backend_url: `http://127.0.0.1:${address.port}`, auth_token: 'test' }) }
  const client = new DesktopBindingClient(localSettings as any, identity as any, fetch, 100)
  try {
    await assert.rejects(client.resolve('conversation'), error => error instanceof Error && ['AbortError', 'TimeoutError'].includes(error.name))
    await assert.rejects(client.commit({} as any, 'test'), error => error instanceof Error && ['AbortError', 'TimeoutError'].includes(error.name))
    await assert.rejects(client.startTurn('session', 'message', 'test'), error => error instanceof Error && ['AbortError', 'TimeoutError'].includes(error.name))
    stall = false
    const recovered = new DesktopBindingClient(localSettings as any, identity as any, fetch, 2_000)
    assert.equal(await recovered.resolve('conversation'), null)
  } finally {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
})

test('overlapping lookups share a request only within one login and return independent bindings', async () => {
  const login = settings.get()
  let calls = 0
  const client = new DesktopBindingClient({ get: () => ({ ...login }) } as any, identity as any, async () => {
    calls++
    return Response.json({ code: 0, data: { runtime_id: 'original' } })
  })
  const first = client.resolve('a')
  const second = client.resolve('a')
  login.auth_token = 'token-b'
  await client.resolve('a')
  assert.equal(calls, 2)
  assert.notEqual(await first, await second)
  await client.resolve('a')
  assert.equal(calls, 3)
})

test('desktop turns send an optional effort without changing the conversation binding', async () => {
  const bodies: Record<string, unknown>[] = []
  const client = new DesktopBindingClient(settings as any, identity as any, async (_input, init) => {
    bodies.push(JSON.parse(String(init?.body)))
    return new Response(JSON.stringify({ code: 0, data: {} }), { status: 200 })
  })
  await client.startTurn('session', 'message-a', 'first', 'low')
  await client.startTurn('session', 'message-b', 'second')
  assert.equal(bodies[0].reasoning_level, 'low')
  assert.equal('reasoning_level' in bodies[1], false)
})

test('desktop history receives folder labels and sizes without local staging paths', async () => {
  let body: any
  const client = new DesktopBindingClient(settings as any, identity as any, async (_input, init) => {
    body = JSON.parse(String(init?.body))
    return Response.json({ code: 0, data: {} })
  })
  const files = [{ name: 'Root/A/report.txt', size: 6 }, { name: 'Root/B/report.txt', size: 9 }]
  await client.startTurn('session', 'msg', 'compare', undefined, files)
  assert.equal(body.text, 'compare')
  assert.deepEqual(body.local_files, files)
})

test('accepts raw recorded receipt only for question answers', async () => {
  const client = new DesktopBindingClient(settings as any, identity as any, async () => Response.json({ recorded: true }))
  await client.recordQuestionAnswer('session', 'turn', 'q', [{}], [{ id: 'a', selected: ['yes'] }])
  await assert.rejects(client.assertCodeAccess(), /projection failed/)
  const invalid = new DesktopBindingClient(settings as any, identity as any, async () => Response.json({ recorded: false }))
  await assert.rejects(invalid.recordQuestionAnswer('session', 'turn', 'q', [{}], []), /projection failed/)
})
