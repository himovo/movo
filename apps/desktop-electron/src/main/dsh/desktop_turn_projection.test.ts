import assert from 'node:assert/strict'
import test from 'node:test'
import { DesktopTurnProjection } from './desktop_turn_projection'
import { DesktopPolicyDeniedError } from './desktop_binding_client'

function event(seq: number, type: any = 'item.updated') {
  return { v: 3 as const, event_id: `e${seq}`, id: `e${seq}`, ts: seq, type, revision: seq, stream_seq: seq, stream_seq_end: seq, payload: {} }
}

test('batches desktop history projection in order and flushes before terminal close', async () => {
  const batches: string[][] = []
  const client = { projectEvents: async (_session: string, _message: string, events: any[]) => {
    batches.push(events.map(value => value.event_id))
  } }
  const projection = new DesktopTurnProjection(client as any, 'session-a', 'message-a')
  projection.accept(event(1))
  projection.accept(event(2))
  projection.accept(event(3, 'run.completed'))
  await projection.flush(true)
  assert.deepEqual(batches.flat(), ['e1', 'e2', 'e3'])
})

test('slow persistence coalesces arriving events without delaying terminal state behind tiny batches', async () => {
  let release!: () => void
  const blocked = new Promise<void>(resolve => { release = resolve })
  const batches: string[][] = []
  const projection = new DesktopTurnProjection({
    projectEvents: async (_session: string, _message: string, events: any[]) => {
      batches.push(events.map(value => value.event_id))
      if (batches.length === 1) await blocked
    },
  } as any, 'session-a', 'message-a')
  projection.accept(event(1))
  const pending = [projection.flush(false)]
  for (let seq = 2; seq <= 20; seq += 1) {
    projection.accept(event(seq, seq === 20 ? 'run.completed' : 'item.updated'))
    pending.push(projection.flush(seq === 20))
  }
  release()
  await Promise.all(pending)
  assert.equal(batches.length, 2)
  assert.deepEqual(batches.flat(), Array.from({ length: 20 }, (_, index) => `e${index + 1}`))
})

test('persists an explicit terminal failure when local dispatch cannot start', async () => {
  const received: any[] = []
  const projection = new DesktopTurnProjection({
    projectEvents: async (_session: string, _message: string, events: any[]) => received.push(...events),
  } as any, 'session-a', 'message-a')
  await projection.fail('connection failed', 7)
  assert.equal(received[0].type, 'run.failed')
  assert.equal(received[0].payload.message, 'connection failed')
})

test('retries a transient projection failure without reordering or duplicating events', async () => {
  let attempts = 0
  const received: string[][] = []
  const projection = new DesktopTurnProjection({
    projectEvents: async (_session: string, _message: string, events: any[]) => {
      attempts += 1
      if (attempts === 1) throw new Error('temporary network failure')
      received.push(events.map(value => value.event_id))
    },
  } as any, 'session-a', 'message-a')
  projection.accept(event(1))
  projection.accept(event(2, 'run.completed'))
  await projection.flush(true)
  assert.equal(attempts, 2)
  assert.deepEqual(received, [['e1', 'e2']])
})

test('retains a batch after retry exhaustion and permits an explicit later flush', async () => {
  let unavailable = true
  let attempts = 0
  const received: string[] = []
  const projection = new DesktopTurnProjection({
    projectEvents: async (_session: string, _message: string, events: any[]) => {
      attempts += 1
      if (unavailable) throw new Error('control plane unavailable')
      received.push(...events.map(value => value.event_id))
    },
  } as any, 'session-a', 'message-a')
  projection.accept(event(1, 'run.completed'))
  await assert.rejects(projection.flush(true), /control plane unavailable/)
  assert.equal(attempts, 3)
  unavailable = false
  await projection.flush(true)
  assert.deepEqual(received, ['e1'])
})

test('cancels the native turn immediately when the control plane revokes Code access', async () => {
  let cancelled = 0
  let attempts = 0
  const projection = new DesktopTurnProjection({
    projectEvents: async () => {
      attempts += 1
      throw new DesktopPolicyDeniedError('revoked')
    },
  } as any, 'session-a', 'message-a', async () => { cancelled += 1 })
  projection.accept(event(1, 'tool/call'))

  await assert.rejects(projection.flush(false), /revoked/)
  assert.equal(attempts, 1)
  assert.equal(cancelled, 1)
})
