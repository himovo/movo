import test from 'node:test'
import assert from 'node:assert/strict'
import { useEvidenceViewer } from '../src/components/chat/useEvidenceViewer'
import { createExecutionStoreV3 } from '../src/features/execution-v3/stores/executionStore'

const source = { id: 'e:ref', citation_id: 'e:ref', document_id: 'doc', chunk_id: 'chunk',
  title: 'Document', source_type: 'document', snippet: 'Text' }
const bundle = { id: 'bundle', sources: [source], ts: 1, summary: '', confirmed_facts: [], open_questions: [] }
const message = { message_id: 'desktop-msg-1', content: '' }
function viewer() {
  const store = createExecutionStoreV3()
  return useEvidenceViewer<typeof message & { evidence_bundles?: typeof bundle[] }>({
    authToken: () => 'test', store: () => store, isGenerating: () => false,
  })
}

test('open a stored source even before the rendered answer syncs to message content', async () => {
  const ui = viewer()
  await ui.openCitation({ ...message, evidence_bundles: [bundle] }, 'e:ref')
  assert.equal(ui.activeKnowledgeSourceBundle.value?.sources[0].chunk_id, 'chunk')
})

test('recover delayed desktop evidence and surface an unavailable reference', async t => {
  const ui = viewer()
  let calls = 0
  const original = globalThis.fetch
  t.after(() => { globalThis.fetch = original })
  globalThis.fetch = async () => {
    calls++
    const events = calls === 2 ? [{ v: 3, event_id: 'evidence', type: 'item.completed',
      item_kind: 'evidence', item_id: 'bundle', ts: 1, revision: 1, payload: bundle }] : []
    return Response.json({ data: { live: calls === 1, events } })
  }
  await ui.openCitation(message, 'e:ref')
  assert.equal(calls, 2)
  assert.equal(ui.knowledgeSourceViewerOpen.value, true)
  ui.closeKnowledgeSourceViewer()
  await ui.openCitation(message, 'e:missing')
  assert.equal(ui.knowledgeSourceViewerOpen.value, false)
  assert.equal(ui.citationError.value, true)
})
