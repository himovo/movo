import test from 'node:test'
import assert from 'node:assert/strict'
import { DesktopCodeRuntime } from './desktop_code_runtime'
import { DesktopNativeRuntime } from './native_session/desktop_native_runtime'

function fixture(mode: string) {
  let attempts = 0
  let jobsPending = true
  const streams: AbortSignal[] = []
  const saved: string[] = []
  const bindings = {
    assertSessionOwner: async () => {},
    startTurn: async () => {
      if (++attempts > 1) throw new Error('409 another Code turn is already running')
    },
    projectEvents: async (_s: string, _m: string, events: any[]) => saved.push(...events.map(e => e.type)),
  }
  const api = {
    request: async (path: string) => {
      if (path.endsWith('/send')) return { accepted: true }
      if (path.includes('/events?')) return { events: [] }
      if (path.endsWith('/cancel')) return { accepted: true, jobsPending, turnPending: false }
      throw new Error(path)
    },
    streamNdjson: async (_path: string, _cb: unknown, signal: AbortSignal) => {
      streams.push(signal)
      await new Promise(done => signal.addEventListener('abort', done))
    },
  }
  const pool = {
    refreshCredentials: async () => {},
    ensureRuntime: async () => ({ runtimeId: 'r', profile: { profile_version: 'v' } }),
  }
  const runtime: any = mode === 'code'
    ? new DesktopCodeRuntime({} as any, {} as any, {} as any, api as any, bindings as any)
    : new DesktopNativeRuntime(pool as any, {} as any, api as any, {} as any, undefined, bindings as any)
  Object.assign(runtime, pool)
  runtime.sessions.set('s', { runtimeId: 'r', profileVersion: 'v', conversationId: 'c' })
  const owner = runtime.turns || runtime
  return { runtime, owner, streams, saved, exit: () => { jobsPending = false } }
}

for (const mode of ['code', 'native']) {
  test(mode + ' rejected second admission preserves original resources', async () => {
    const { runtime, owner, streams, saved } = fixture(mode)
    await runtime.send('s', 'first')
    const projection = owner.projections.get('s')
    const leases = owner.leases || owner.credentialLeases
    const lease = leases.get('s')
    await assert.rejects(runtime.send('s', 'second'), /409/)
    assert.equal(streams[0].aborted, false)
    assert.equal(owner.projections.get('s'), projection)
    assert.equal(leases.get('s'), lease)
    assert.deepEqual(saved, [])
    projection.stop()
    lease.stop()
  })
}

for (const mode of ['code', 'native']) {
  test(mode + ' one stop settles after the last job exits even when turn/end arrived early', async () => {
    const { runtime, owner, streams, saved, exit } = fixture(mode)
    const sent = await runtime.send('s', 'first')
    const projection = owner.projections.get('s')
    const leases = owner.leases || owner.credentialLeases
    try {
      assert.equal((await runtime.cancel('s', 'user_cancelled', sent.messageId)).jobs_pending, true)
      projection.turn.accept({ type: 'run.cancelled', event_id: 'late', stream_seq: 10 })
      assert.equal(streams[0].aborted, false)
      assert.equal(saved.length, 0)
      exit()
      for (let i = 0; i < 80 && !streams[0].aborted; i++) await new Promise(done => setTimeout(done, 50))
      assert.deepEqual(saved, ['run.cancelled'])
      assert.equal(owner.projections.size, 0)
      assert.equal(leases.size, 0)
      assert.equal(streams[0].aborted, true)
    } finally {
      projection.stop()
      leases.get('s')?.stop()
    }
  })
}
