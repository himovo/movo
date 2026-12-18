import assert from 'node:assert/strict'
import { createExecutionStoreV3 } from '../src/features/execution-v3/stores/executionStore'
import { streamingAnswer } from '../src/features/execution-v3/domain/streamingAnswer'
import type { ExecutionEventV3 } from '../src/features/execution-v3/domain/protocol'

for (const finalKind of ['commentary', 'final_answer'] as const) {
  const store = createExecutionStoreV3()
  let revision = 0
  function apply(type: ExecutionEventV3['type'], text: string) {
    const done = type === 'item.completed'
    const id = String(++revision)
    store.applyEvent({ v: 3, event_id: id, id, ts: revision, type, revision,
      item_id: 'answer', item_kind: done ? finalKind : 'final_answer', payload: { text, provisional: !done } })
  }
  apply('item.started', '')
  apply('item.delta', 'hello ')
  assert.deepEqual(streamingAnswer(store.state, '', true), { text: 'hello ', provisionalId: 'answer' })
  apply('item.delta', 'world')
  assert.equal(streamingAnswer(store.state, '', true).text, 'hello world')
  apply('item.completed', 'hello world')
  assert.deepEqual(streamingAnswer(store.state, '', true), { text: finalKind === 'commentary' ? '' : 'hello world' })
  assert.equal(streamingAnswer(store.state, 'history', false).text, 'history')
}
