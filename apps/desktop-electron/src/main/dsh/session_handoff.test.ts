import assert from 'node:assert/strict'
import test from 'node:test'
import { handoff, SessionPreparations } from './session_handoff'

test('concurrent identical preparations share the result, different model requests cannot alias it', async () => {
  const requests = new SessionPreparations<number>()
  let count = 0
  const start = async () => ++count
  const first = requests.run('one', 'a', true, start)
  const second = requests.run('one', 'a', true, start)
  await assert.rejects(requests.run('one', 'b', true, start), /busy/)
  assert.deepEqual(await Promise.all([first, second]), [1, 1])
  assert.equal(await requests.run('one', 'b', true, start), 2)
})

for (const preset of ['code', 'askai-desktop-native']) {
  test(preset + ' handoff verifies creation before replacing the business binding', async () => {
    const previous = { binding_id: 'old', conversation_id: 'one', preset_id: preset, kernel_session_id: 'dsh-previous' }
    const runtime = { runtimeId: 'new', profile: { profile_version: 'v2', model_instance_id: 'b' } }
    const workspace = preset === 'code' ? 'workspace' : undefined
    const calls: string[] = []
    const api = { request: async (url: string, { method, body }: any) => {
      calls.push(method)
      assert.ok(url.startsWith('/v1/runtimes/new/sessions'))
      if (method === 'DELETE') return
      assert.match(body.seedRuntimeId, /^journal:[0-9a-f]{64}$/)
      assert.equal(body.seedSessionId, previous.kernel_session_id)
      assert.equal(body.workspaceId, workspace)
      assert.equal(body.seed, undefined)
      return body
    } }
    let reject = false
    const bindings = { replace: async (input: any) => {
      calls.push('replace')
      assert.equal(input.conversation_id, 'one')
      assert.equal(input.binding_id, 'old')
      if (reject) throw new Error('conflict')
      return { binding_id: 'replacement' }
    } }
    const run = () => handoff(previous as any, runtime as any, 'isolation', api as any, bindings as any, () => {}, workspace)
    const next = await run()
    assert.equal(next.binding_id, 'replacement')
    assert.equal(next.model_instance_id, 'b')
    reject = true
    await assert.rejects(run(), /conflict/)
    assert.deepEqual(calls, ['POST', 'replace', 'POST', 'replace', 'DELETE'])
  })
}

import { DesktopBindingClient, DesktopPreparationChangedError } from './desktop_binding_client'

test('only retry a rejected policy preparation once, sharing the retry with concurrent callers', async () => {
  const preparations = new SessionPreparations<string>()
  let count = 0
  const client = new DesktopBindingClient(
    { get: () => ({ backend_url: 'http://localhost', auth_token: 'test' }) } as any,
    { get: async () => 'device' } as any,
    async () => new Response(JSON.stringify({ detail: 'Desktop policy changed during preparation' }), { status: 409 }),
  )
  const start = async () => {
    if (++count === 1) await client.replace({ conversation_id: 'one' } as any)
    return 'ready'
  }
  const run = () => preparations.run('one', 'model', true, start)
  assert.deepEqual(await Promise.all([run(), run()]), ['ready', 'ready'])
  assert.equal(count, 2)
  for (const [error, expected] of [[new DesktopPreparationChangedError(), 2], [new Error('timeout'), 1]] as const) {
    count = 0
    await assert.rejects(preparations.run('one', 'model', true, async () => { count++; throw error }))
    assert.equal(count, expected)
  }
  count = 0
  const pending = run()
  preparations.clear()
  await assert.rejects(pending, DesktopPreparationChangedError)
  assert.equal(count, 1)
})
