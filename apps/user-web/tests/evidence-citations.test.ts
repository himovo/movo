import assert from 'node:assert/strict'
import test from 'node:test'
import { answerEvidenceBundle, citationBundle, citationReference, sourceMatchesCitation } from '../src/features/execution-v3/domain/evidenceCitations'
import { mergeEvidenceBundles } from '../src/composables/evidenceBundles'
import type { EvidenceBundleItem, EvidenceSourceItem } from '../src/features/execution-v3/domain/delivery'

test('only recognized internal references resolve to authorized evidence rows', () => {
  assert.equal(citationReference('#knowledge-source=doc%3Ac1'), 'doc:c1')
  for (const value of ['https://example.com', '#knowledge-source=%ZZ', '#knowledge-source=javascript:alert(1)/bad']) {
    assert.equal(citationReference(value), null)
  }
  const source: EvidenceSourceItem = { id: 'doc:c1', citation_id: 'doc:c1', title: 'Guide', snippet: '', source_type: 'document', document_id: 'doc', chunk_id: 'c1' }
  assert.ok(sourceMatchesCitation(source, 'doc:c1'))
  assert.ok(!sourceMatchesCitation(source, 'other:c1'))
})

test('final explicit citation wins over earlier candidate without mutating stored events', () => {
  const source: EvidenceSourceItem = { id: 'doc:c1', title: 'Guide', snippet: 'Source', source_type: 'document', document_id: 'doc', chunk_id: 'c1', citation_status: 'candidate', retrieval_channels: ['wiki'] }
  const first: EvidenceBundleItem = { id: 'first', ts: 1, summary: '', sources: [source], confirmed_facts: [], open_questions: [] }
  const second: EvidenceBundleItem = { ...first, id: 'final', sources: [{ ...source, citation_status: 'cited', retrieval_channels: ['graph'] }] }
  const merged = mergeEvidenceBundles([first, second])!
  assert.equal(merged.sources.length, 1)
  assert.equal(merged.sources[0].citation_status, 'cited')
  assert.deepEqual(merged.sources[0].retrieval_channels, ['wiki', 'graph'])
  assert.equal(source.citation_status, 'candidate')
})

test('answer sources exclude unrelated retrieved documents and their channels', () => {
  const base: EvidenceSourceItem = { id: 'doc:c1', citation_id: 'doc:c1', title: 'Guide', snippet: 'Source', source_type: 'document', document_id: 'doc', chunk_id: 'c1', citation_status: 'cited', retrieval_channels: ['original'] }
  const unrelated: EvidenceSourceItem = { ...base, id: 'other:c2', citation_id: 'other:c2', document_id: 'other', chunk_id: 'c2', citation_status: 'candidate', retrieval_channels: ['wiki', 'graph'] }
  const bundle: EvidenceBundleItem = { id: 'answer', ts: 1, summary: '', sources: [base, unrelated], confirmed_facts: [], open_questions: [] }
  const visible = answerEvidenceBundle(bundle, 'Supported [1](#knowledge-source=doc%3Ac1).')!
  assert.deepEqual(visible.sources.map(source => source.document_id), ['doc'])
  assert.deepEqual(visible.sources[0].retrieval_channels, ['original'])
  assert.equal(bundle.sources.length, 2)
})

test('code examples are not citations and all-candidate evidence is not shown', () => {
  const source: EvidenceSourceItem = { id: 'doc:c1', title: 'Guide', snippet: 'Source', source_type: 'document', document_id: 'doc', chunk_id: 'c1', citation_status: 'candidate' }
  const bundle: EvidenceBundleItem = { id: 'answer', ts: 1, summary: '', sources: [source], confirmed_facts: [], open_questions: [] }
  assert.equal(answerEvidenceBundle(bundle, '`Example [1](#knowledge-source=doc%3Ac1)`'), null)
})

test('a passage found by search remains openable when its original-read reference is cited', () => {
  const source: EvidenceSourceItem = { id: 'e:compact', citation_id: 'e:compact', title: 'Guide',
    snippet: 'Source', source_type: 'document', document_id: 'doc', chunk_id: 'c1',
    citation_status: 'candidate', retrieval_channels: ['original'] }
  const bundle: EvidenceBundleItem = { id: 'answer', ts: 1, summary: '', sources: [source], confirmed_facts: [], open_questions: [] }
  for (const reference of ['e:compact', 'doc:c1']) {
    assert.ok(sourceMatchesCitation(source, reference))
    assert.equal(answerEvidenceBundle(bundle, `Supported [1](#knowledge-source=${encodeURIComponent(reference)}).`)?.sources[0], source)
  }
  assert.ok(!sourceMatchesCitation(source, 'other:c1'))
})

test('direct clicks resolve repeated search references before display deduplication', () => {
  const bundle = (id: string): EvidenceBundleItem => ({
    id, ts: 1, summary: '', confirmed_facts: [], open_questions: [],
    sources: [{ id, citation_id: id, document_id: 'd', chunk_id: 'c', title: 'Title', snippet: 'Text', source_type: 'document' }],
  })
  const rows = [bundle('e:old'), bundle('e:new')]
  assert.equal(mergeEvidenceBundles(rows)?.sources.length, 1)
  assert.equal(citationBundle(rows, 'e:new'), rows[1])
  assert.equal(citationBundle(rows, 'e:unknown'), undefined)
})
