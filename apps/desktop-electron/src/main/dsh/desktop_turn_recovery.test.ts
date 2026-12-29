import { DesktopBindingClient } from './desktop_binding_client'
import { DshRuntimeApiClient } from './runtime_api_client'
import test from 'node:test'
import assert from 'node:assert/strict'
import { followDesktopEvents } from './desktop_event_stream'
import { recoverDesktopTurn } from './desktop_turn_recovery'
import { cancelLocalTurn, cancelTrackedTurn, persistTerminal } from './desktop_turn_control'
import { DesktopTurnProjection } from './desktop_turn_projection'

const native = (cursor: number, nativeType = 'turn/start') => ({
  cursor, nativeType, time: cursor, data: { reason: { kind: 'error' } },
})
const end = {
  type: 'run.cancelled' as const, v: 3 as const, ts: 10, stream_seq: 10, stream_seq_end: 10,
  id: 'end', event_id: 'end', revision: 10, payload: {},
}

test('a dropped stream and EOF resume from native cursors, ignoring duplicate replay', async () => {
  const seen: number[] = []
  const abort = new AbortController()
  const paths: string[] = []
  const api = {
    streamNdjson: async (path: string, receive: (event: unknown) => void) => {
      paths.push(path)
      if (paths.length === 1) { receive(native(5)); throw new Error('offline') }
      if (paths.length === 2) return
      receive(native(7))
      abort.abort()
      receive(native(8))
    },
    request: async () => ({ events: [native(5), native(6)] }),
  }
  const running = setInterval(() => {}, 500)
  try {
    await followDesktopEvents(api as any, 'r', 's', 4, event => seen.push(event.cursor), abort.signal, { retryDelays: [1, 2] })
    assert.deepEqual(seen, [5, 6, 7])
    assert.deepEqual(paths.map(p => p.split('=')[1]), ['4', '6', '6'])
  } finally { clearInterval(running) }
})

test('a pending job holds the terminal until both cancellation flags have cleared', async () => {
  const history: any[] = []
  const turn = new DesktopTurnProjection({ projectEvents: async (_s: string, _m: string, events: any[]) => history.push(...events) } as any, 's', 'm')
  let jobsPending = true
  const api = { request: async () => {
    turn.accept(end)
    return { accepted: true, turnPending: false, jobsPending }
  } }
  const cancel = () => cancelLocalTurn(api as any, 'r', 's', 'stop', () => true, turn, 1)
  assert.equal((await cancel()).jobs_pending, true)
  assert.equal(history.length, 0)
  jobsPending = false
  assert.equal((await cancel()).jobs_pending, false)
  await turn.cancel('stop', 11)
  assert.deepEqual(history, [end])
})

test('a replacement cannot receive a retry addressed to the previous turn', async () => {
  let calls = 0
  const api = { request: async () => { calls++; return { accepted: true, turnPending: true, jobsPending: false } } }
  await assert.rejects(cancelLocalTurn(api as any, 'r', 's', 'stop', () => !calls, undefined, 1), /changed/)
  assert.equal(calls, 1)
})

function historyFixture() {
  const input = { messageId: 'm', conversationId: 'c', stop: false }
  const binding = { active_message_id: 'm', active_status: 'running', turn_after: 4,
    preset_id: 'code', conversation_id: 'c', kernel_session_id: 's', runtime_id: 'r' }
  const saved: any[] = []
  const calls: string[] = []
  const options: any = {
    native: false, projections: new Map(), valid: () => true, release: () => {},
    subscribe: () => () => {},
    bindings: {
      resolve: async () => binding,
      projectEvents: async (_s: string, _m: string, events: any[]) => saved.push(...events),
    },
    api: { request: async (path: string) => {
      calls.push(path)
      if (path.endsWith('/sessions/s')) return { sessionId: 's', presetId: 'code', status: 'idle' }
      if (path.endsWith('/events?after=4')) return { events: [native(5), native(6, 'turn/end')] }
      throw new Error(path)
    } },
  }
  return { input, options, saved, calls, binding }
}

test('read-only recovery replays the actual end without creating or cancelling a task', async () => {
  const { input, options, saved, calls } = historyFixture()
  assert.equal(await recoverDesktopTurn({ ...input, stop: true }, options), true)
  assert.deepEqual(saved.map(e => e.type), ['run.started', 'run.failed'])
  assert.equal(calls.length, 2)
})

test('no recovery on mismatched identity, unconfirmed transport failure or stale session', async () => {
  const { input, options, saved, calls } = historyFixture()
  assert.equal(await recoverDesktopTurn({ ...input, messageId: 'other' }, options), false)
  assert.equal(calls.length, 0)
  options.api.request = async () => { throw new Error('timeout') }
  await assert.rejects(recoverDesktopTurn(input, options), /timeout/)
  assert.equal(saved.length, 0)
  options.api.request = async () => { throw new Error('session is not live: s') }
  assert.equal(await recoverDesktopTurn(input, options), true)
  assert.deepEqual(saved.map(e => e.type), ['run.failed'])
})

test('terminal flush cannot release the next projection', async () => {
  const projections = new Map()
  const successor = {}
  const turn = new DesktopTurnProjection({ projectEvents: async () => projections.set('s', successor) } as any, 's', 'm')
  projections.set('s', { turn, stop: () => assert.fail() })
  turn.accept(end)
  await persistTerminal(projections, 's', turn, () => assert.fail())
  assert.equal(projections.get('s'), successor)
})

test('an open stream without heartbeats times out without aborting its owner', async () => {
  const owner = new AbortController()
  const connection = { baseUrl: 'http://localhost', authToken: '', kernelVersion: '', protocolVersion: '', generation: 1 }
  const api = new DshRuntimeApiClient(() => connection, async (_, init) => {
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('\n'))
        init!.signal!.addEventListener('abort', () => controller.error(new Error('stream aborted')))
      },
    }))
  })
  const keepAlive = setInterval(() => {}, 100)
  try {
    await assert.rejects(api.streamNdjson('/events', () => assert.fail(), owner.signal, 20), /stream aborted/)
    assert.equal(owner.signal.aborted, false)
  } finally { clearInterval(keepAlive) }
})

test('a restored cancellation keeps the hold across a later idle probe and turn/end', async () => {
  const { input, options, saved } = historyFixture()
  let pending = true
  let first = true
  options.api.request = async (path: string) => {
    if (path.endsWith('/sessions/s')) return { sessionId: 's', presetId: 'code', status: 'idle' }
    if (path.endsWith('/cancel')) return { accepted: true, turnPending: false, jobsPending: pending }
    const events = first ? [] : [native(6, 'turn/end')]
    first = false
    return { events }
  }
  const stop = () => recoverDesktopTurn({ ...input, stop: true }, options)
  assert.equal(await stop(), false)
  assert.equal(await recoverDesktopTurn(input, options), false)
  assert.equal(saved.length, 0)
  pending = false
  assert.equal(await stop(), true)
  assert.deepEqual(saved.map(e => e.type), ['run.cancelled'])
  assert.equal(options.projections.size, 0)
})

test('only the original missing runtime or session can settle a live cancellation', async () => {
  const turn = new DesktopTurnProjection({} as any, 's', 'm')
  const cancel = (message: string) => cancelLocalTurn({
    request: async () => { throw new Error(message) },
  } as any, 'r', 's', 'stop', () => true, turn)
  await assert.rejects(cancel('runtime not found: unrelated'))
  await assert.rejects(cancel('network timeout'))
  assert.equal(turn.held, false)
  assert.equal((await cancel('session is not live: s')).accepted, true)
})

test('a lost follow-up cannot clear the pending jobs guard', async () => {
  const turn = new DesktopTurnProjection({} as any, 's', 'm')
  let attempts = 0
  const result = await cancelLocalTurn({ request: async () => {
    if (attempts++) throw new Error('offline')
    return { accepted: true, turnPending: false, jobsPending: true }
  } } as any, 'r', 's', 'stop', () => true, turn, 1)
  assert.equal(result.jobs_pending, true)
  assert.equal(turn.held, true)
})

test('synthetic desktop terminals follow durable history even when native cursors reset', async () => {
  for (const stop of [false, true]) {
    const { input, options, binding, saved } = historyFixture()
    Object.assign(binding, { turn_after: stop ? undefined : -1, event_cursor: 100 })
    options.api.request = async (path: string) => {
      if (!stop) throw new Error('runtime not found: r')
      if (path.endsWith('/cancel')) return { accepted: true, jobsPending: false, turnPending: false }
      return { sessionId: 's', presetId: 'code', status: 'idle' }
    }
    assert.equal(await recoverDesktopTurn({ ...input, stop }, options), true)
    assert.equal(saved[0].stream_seq, 101)
    assert.equal(saved[0].stream_seq_end, 101)
  }
})

test('a renderer surviving the fast retry budget replays once, then detaches on unsubscribe', async () => {
  const abort = new AbortController()
  const seen: number[] = []
  let attaches = 0
  const api = {
    streamNdjson: async (_path: string, receive: (e: unknown) => void) => {
      if (++attaches === 1) receive(native(5))
      if (attaches === 3) { receive(native(6)); receive(native(7)); abort.abort() }
    },
    request: async () => ({ events: attaches === 2 ? [native(5), native(6)] : [] }),
  }
  const timer = setTimeout(() => abort.abort(), 500)
  try {
    await followDesktopEvents(api as any, 'r', 's', 4, e => seen.push(e.cursor), abort.signal,
      { retryDelays: [1], rendererRetryMs: 2 })
    assert.deepEqual(seen, [5, 6, 7])
    assert.equal(attaches, 3)
  } finally { clearTimeout(timer) }
})

test('wrong-device binding conflicts are distinct from transient local errors', async () => {
  const { input, options, calls } = historyFixture()
  let status = 409
  options.bindings = new DesktopBindingClient(
    { get: () => ({ backend_url: 'http://localhost', user_id: 'u', auth_token: 'test' }) } as any,
    { get: async () => 'device' } as any,
    async () => Response.json({ detail: 'Code Session belongs to another desktop device' }, { status }),
  )
  const stop = () => recoverDesktopTurn({ ...input, stop: true }, options)
  assert.equal(await stop(), null)
  status = 503
  await assert.rejects(stop())
  assert.equal(calls.length, 0)
})

test('overlapping stops share a request and delayed retries cannot cancel a successor', async () => {
  let current = true
  let count = 0
  const turn = new DesktopTurnProjection({} as any, 's', 'm')
  const api = { request: async () => {
    count++
    return { accepted: true, jobsPending: true, turnPending: false }
  } }
  const stop = () => cancelTrackedTurn(api as any, 'r', 's', 'stop', () => current, turn, async () => assert.fail(), 15)
  const first = stop()
  assert.equal(first, stop())
  assert.equal((await first).jobs_pending, true)
  current = false
  await new Promise(done => setTimeout(done, 45))
  assert.equal(count, 2)
})
