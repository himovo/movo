import assert from 'node:assert/strict'
import test from 'node:test'
import { sourceViewerSelection } from '../src/components/chat/knowledgeSourceSelection'

test('opens the clicked paragraph first and excludes other document versions', () => {
  const base = { title: 'Guide', snippet: 'text', source_type: 'document', document_id: 'doc' }
  const first = { ...base, id: 'first', chunk_id: 'c1', source_anchor: { generationId: 'v2' } }
  const clicked = { ...base, id: 'selected', chunk_id: 'raw-c2', source_anchor: { generationId: 'v2' } }
  const old = { ...base, id: 'old', chunk_id: 'old-c', source_anchor: { generationId: 'v1' } }
  const foreign = { ...base, id: 'other', document_id: 'other', chunk_id: 'c3' }
  assert.deepEqual(sourceViewerSelection([first, clicked, old, foreign], clicked).map(item => item.id), ['selected', 'first'])
})
