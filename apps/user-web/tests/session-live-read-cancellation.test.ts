import assert from 'node:assert/strict'
import test from 'node:test'
import { startSessionLiveStream } from '../src/composables/useSessionLiveStream'

const tick = () => new Promise<void>(resolve => setImmediate(resolve))

function source() {
  const calls: Array<{ url: string; headers: Record<string, string> }> = []
  const controllers: ReadableStreamDefaultController<Uint8Array>[] = []
  const fetchImpl = (async (url, init) => {
    calls.push({ url: String(url), headers: init?.headers as Record<string, string> })
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controllers.push(controller)
        init?.signal?.addEventListener('abort', () => {
          try { controller.error(init.signal?.reason) } catch { /* already closed */ }
        }, { once: true })
      },
    })
    return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })
  }) as typeof fetch
  return { calls, controllers, fetchImpl }
}

test('stopping an active response body settles without an unhandled abort or retry', async () => {
  const stream = source()
  const delays: number[] = []
  const handle = startSessionLiveStream({
    sessionId: 'session', paneKey: 'pane', fetchImpl: stream.fetchImpl,
    sleep: async ms => { delays.push(ms) },
  })
  await tick()
  handle.stop()
  await handle.done
  await tick()
  assert.equal(stream.calls.length, 1)
  assert.deepEqual(delays, [])
})

test('fresh reopening cancels the old reader and immediately uses the authoritative cursor', async () => {
  const stream = source()
  const delays: number[] = []
  const handle = startSessionLiveStream({
    sessionId: 'session', paneKey: 'pane', fetchImpl: stream.fetchImpl,
    lastEventId: 'old-cursor', sleep: async ms => { delays.push(ms) },
  })
  try {
    await tick()
    handle.openFreshStream('authoritative-cursor')
    await tick()
    assert.equal(stream.calls.length, 2)
    assert.equal(stream.calls[1]?.url, '/askai-api/api/sessions/session/live?after=authoritative-cursor')
    assert.equal(stream.calls[1]?.headers['Last-Event-ID'], undefined)
    assert.deepEqual(delays, [])
  } finally {
    handle.stop()
    await handle.done
    await tick()
  }
})

test('a response body disconnect reconnects with the last delivered event cursor', async () => {
  const stream = source()
  const delays: number[] = []
  const handle = startSessionLiveStream({
    sessionId: 'session', paneKey: 'pane', fetchImpl: stream.fetchImpl, random: () => 0.5,
    sleep: async ms => { delays.push(ms) },
  })
  try {
    await tick()
    stream.controllers[0]!.enqueue(new TextEncoder().encode(
      'id: cursor-1\nevent: turn.started\ndata: ' + JSON.stringify({
        session_id: 'session', revision: '1', run_id: 'run', message_id: 'message',
        initiator_user_id: 'author', status: 'running',
      }) + '\n\n',
    ))
    await tick()
    stream.controllers[0]!.error(new TypeError('test connection lost'))
    await tick()
    assert.equal(stream.calls.length, 2)
    assert.equal(stream.calls[1]?.headers['Last-Event-ID'], 'cursor-1')
    assert.deepEqual(delays, [1000])
  } finally {
    handle.stop()
    await handle.done
    await tick()
  }
})
