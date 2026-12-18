import assert from 'node:assert/strict'
import test from 'node:test'
import { NativeTurnProjection } from './native_turn_projection'

function native(cursor: number, nativeType: string, data: Record<string, unknown>) {
  return { cursor, nativeType, time: 1_000 + cursor, data }
}

test('keeps a text-only update in the execution timeline when a tool follows', () => {
  const projector = new NativeTurnProjection('session-progress')
  assert.equal(projector.accept(native(1, 'assistant/message', {
    turn: 1, step: 1, message: { content: [{ type: 'text', text: 'Inspecting the project.' }] },
  })).length, 0)
  const events = projector.accept(native(2, 'tool/call', {
    callId: 'bash-1', name: 'bash', arguments: { command: 'pwd' },
  }))
  assert.deepEqual(events.map(event => event.item_kind), ['commentary', 'tool'])
  assert.equal(events[0].payload.text, 'Inspecting the project.')
  assert.equal(events[0].payload.retract_provisional, true)
})

test('commits the last text-only message as the final answer', () => {
  const projector = new NativeTurnProjection('session-final')
  assert.equal(projector.accept(native(1, 'assistant/message', {
    turn: 1, step: 1, message: { content: [{ type: 'text', text: 'The project is current.' }] },
  })).length, 0)
  const events = projector.accept(native(2, 'turn/end', { reason: { kind: 'stop' } }))
  assert.deepEqual(events.map(event => event.type), ['item.completed', 'run.completed'])
  assert.equal(events[0].item_kind, 'final_answer')
})

test('does not publish a provisional final answer when the turn fails', () => {
  const projector = new NativeTurnProjection('session-failure')
  projector.accept(native(1, 'assistant/message', {
    turn: 1, step: 1, message: { content: [{ type: 'text', text: 'Checking.' }] },
  }))
  const events = projector.accept(native(2, 'turn/end', { reason: { kind: 'error' } }))
  assert.deepEqual(events.map(event => event.item_kind), ['commentary', undefined])
  assert.equal(events[1].type, 'run.failed')
})
