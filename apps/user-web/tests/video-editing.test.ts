import assert from 'node:assert/strict'
import test from 'node:test'
import { editingModels, submitEdit } from '../src/components/chat/video/videoEdits'
import type { Job, VideoModel, Operation } from '../src/components/chat/video/videos'

const source: Job = {
  id: 'original',
  model_id: 'original-model',
  model: 'Original',
  status: 'completed',
  url: 'https://storage.example/private',
  object_path: 'private',
  created_at: '2026-01-01',
}
function option(id: string, operations?: Operation[]): VideoModel {
  return { id, displayName: id, video: { resolution: '', ratio: '', firstFrame: false, maxDuration: 45, operations } }
}

test('preview stays read-only for generation-only models and prioritizes the original if available', () => {
  const other = option('other', ['extend'])
  const original = option('original-model', ['edit'])
  assert.deepEqual(editingModels([option('legacy'), option('empty', [])], source), [])
  assert.deepEqual(editingModels([other, option('legacy'), original], source), [original, other])
})

test('edit requests use only a source ID and an allowed mode', async () => {
  const saved = globalThis.fetch
  let requests = 0
  globalThis.fetch = async (path, init) => {
    requests++
    assert.equal(path, '/askai-api/api/videos/original/edit')
    assert.deepEqual(JSON.parse(String(init?.body)), {
      operation: 'reference', model_id: 'another', prompt: 'night', request_id: 'one-request',
    })
    return Response.json({ id: 'revision' })
  }
  try {
    const model = option('another', ['reference'])
    await assert.rejects(submitEdit(source, model, 'edit', 'night', 'one-request'))
    assert.equal(await submitEdit(source, model, 'reference', ' night ', 'one-request'), 'revision')
    assert.equal(requests, 1)
  } finally {
    globalThis.fetch = saved
  }
})
