import assert from 'node:assert/strict'
import test from 'node:test'
import { projectNativeEvent } from './native_event_projector'

function native(cursor: number, nativeType: string, data: Record<string, unknown>) {
  return { cursor, nativeType, time: 1_000 + cursor, data }
}

test('projects official code dispatch calls and results without inventing commentary', () => {
  const started = projectNativeEvent('s1', native(4, 'tool/code-dispatch-start', {
    subCallId: 'bash-1', parentCallId: 'code-1', rootCallId: 'code-1', name: 'bash',
    arguments: JSON.stringify({ command: 'npm test', description: '运行测试' }),
  }))
  const completed = projectNativeEvent('s1', native(5, 'tool/code-dispatch', {
    subCallId: 'bash-1', parentCallId: 'code-1', rootCallId: 'code-1', name: 'bash',
    arguments: JSON.stringify({ command: 'npm test', description: '运行测试' }), content: [{ type: 'text', text: '{"exitCode":0}' }], isError: false,
  }))
  assert.equal(started?.item_kind, 'tool')
  assert.equal(started?.payload.name, 'bash')
  assert.equal(started?.payload.code_dispatch, true)
  assert.deepEqual(started?.payload.args, { command: 'npm test', description: '运行测试' })
  assert.equal(completed?.type, 'item.completed')
  assert.equal(completed?.payload.result_summary, '{"exitCode":0}')
})

test('normalizes JSON tool arguments and safely ignores malformed wire values', () => {
  const read = projectNativeEvent('s1', native(6, 'tool/call', {
    callId: 'read-1', name: 'read', arguments: '{"file_path":"src/HomeHero.vue"}',
  }))
  const malformed = projectNativeEvent('s1', native(7, 'tool/call', {
    callId: 'bash-2', name: 'bash', arguments: '{not-json',
  }))
  assert.deepEqual(read?.payload.args, { file_path: 'src/HomeHero.vue' })
  assert.deepEqual(malformed?.payload.args, {})
})

test('preserves model delta language verbatim and projects native approval identity', () => {
  const delta = projectNativeEvent('s1', native(8, 'assistant/chunk', {
    messageId: 'm1', chunk: { type: 'text-delta', text: '正在检查 tests。' },
  }))
  const approval = projectNativeEvent('s1', native(9, 'approval/asked', {
    id: 'approval-9', toolName: 'bash', callId: 'bash-2', reason: 'requires escalation',
  }))
  assert.equal(delta?.payload.text, '正在检查 tests。')
  assert.equal(approval?.item_kind, 'approval')
  assert.equal(approval?.payload.approval_id, 'approval-9')
})

test('keeps streamed model explanation when the tool-call completion message has no repeated text', () => {
  const delta = projectNativeEvent('s1', native(10, 'assistant/chunk', {
    turn: 2, step: 3, chunk: { type: 'text-delta', text: '我会先检查项目文件。' },
  }))
  const completed = projectNativeEvent('s1', native(11, 'assistant/message', {
    turn: 2, step: 3, message: { id: 'different-final-uuid', content: [{ type: 'tool-call', name: 'read' }] },
  }))
  assert.equal(delta?.item_kind, 'final_answer')
  assert.equal(completed?.item_kind, 'commentary')
  assert.equal(delta?.item_id, 'assistant:2:3')
  assert.equal(completed?.item_id, 'assistant:2:3')
  assert.equal(completed?.payload.text, '我会先检查项目文件。')
})

test('does not overwrite tool metadata when a native result omits it', () => {
  const completed = projectNativeEvent('s1', native(12, 'tool/result', {
    message: {
      source: { kind: 'tool', callId: 'run-code-1' },
      content: [{ type: 'tool-result', content: [{ type: 'text', text: 'ok' }] }],
    },
  }))
  assert.equal(completed?.item_id, 'run-code-1')
  assert.equal(Object.hasOwn(completed?.payload || {}, 'name'), false)
  assert.equal(Object.hasOwn(completed?.payload || {}, 'args'), false)
})

test('preserves bounded native failure details for an actionable terminal state', () => {
  const failed = projectNativeEvent('s1', native(13, 'turn/end', {
    reason: { kind: 'error', error: { message: 'fetch failed', code: 'UNKNOWN' } },
  }))
  assert.equal(failed?.type, 'run.failed')
  assert.equal(failed?.payload.message, 'fetch failed')
  assert.equal(failed?.payload.code, 'UNKNOWN')
})

test('projects automatic Skill selection as a user-facing activity and hides its internal tool call', () => {
  const call = projectNativeEvent('s1', native(14, 'tool/call', {
    callId: 'skill-1', name: 'skill', arguments: '{"name":"anti-fraud-a1"}',
  }))
  const selected = projectNativeEvent('s1', native(15, 'skill/selected', {
    sourceId: 'personal-skill-1', displayName: 'anti-fraud',
    sourceScope: 'personal', selectionMode: 'automatic',
  }))
  const result = projectNativeEvent('s1', native(16, 'tool/result', {
    message: {
      source: { kind: 'tool', callId: 'skill-1' },
      content: [{ type: 'tool-result', content: [{ type: 'text', text: 'loaded' }] }],
    },
  }))
  assert.equal(call, null)
  assert.equal(result, null)
  assert.equal(selected?.type, 'item.completed')
  assert.equal(selected?.item_kind, 'activity')
  assert.deepEqual(selected?.payload, {
    category: 'skill', skill_name: 'anti-fraud',
    source_scope: 'personal', selection_mode: 'automatic',
  })
})

test('projects organization and manual Skill selection through the same activity contract', () => {
  const selected = projectNativeEvent('s2', native(17, 'skill/selected', {
    sourceId: 'org-skill-1', displayName: 'Legal review',
    sourceScope: 'organization', selectionMode: 'manual',
  }))
  assert.deepEqual(selected?.payload, {
    category: 'skill', skill_name: 'Legal review',
    source_scope: 'organization', selection_mode: 'manual',
  })
})

test('projects direct native tool results with final artifacts and failures', () => {
  const completed = projectNativeEvent('s3', native(18, 'tool/result', {
    message: { source: { kind: 'tool', callId: 'export-1' }, content: [{ type: 'text', text: JSON.stringify({
      documents: [{ object_path: 'artifacts/deck.pptx', filename: 'deck.pptx' }],
    }) }] },
  }))
  const failed = projectNativeEvent('s3', native(19, 'tool/result', {
    message: { source: { kind: 'tool', callId: 'export-2' }, isError: true, content: [{ type: 'text', text: 'generation failed' }] },
  }))
  assert.equal(completed?.payload.result_summary, '{"documents":[{"object_path":"artifacts/deck.pptx","filename":"deck.pptx"}]}')
  assert.deepEqual(completed?.payload.artifacts, [{ object_path: 'artifacts/deck.pptx', filename: 'deck.pptx' }])
  assert.equal(failed?.type, 'item.failed')
  assert.equal(failed?.payload.error, 'generation failed')
})

test('projects presented local files as delivery artifacts without exposing their paths', () => {
  const projected = projectNativeEvent('s3', native(20, 'deliverables/presented', {
    files: [{ path: '/workspace/deck.pptx', description: 'Board deck' }],
  }))
  assert.equal(projected?.type, 'item.completed')
  assert.deepEqual(projected?.payload.artifacts, [{
    id: 'local:s3:20:0', local_session_id: 's3', local_artifact_id: '20:0',
    filename: 'deck.pptx', title: 'Board deck', lifecycle: 'final', visibility: 'user',
  }])
})
