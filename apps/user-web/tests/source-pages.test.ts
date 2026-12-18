import assert from 'node:assert/strict'
import { sourceProvenancePages } from '../src/components/execution/sourcePages'

assert.deepEqual(sourceProvenancePages(undefined), [])
assert.deepEqual(sourceProvenancePages({ doclingMeta: { doc_items: [
  { prov: [{ page_no: 3 }, { page_no: 1 }] },
  { prov: [{ page_no: 2 }, { page_no: 3 }, { page_no: 0 }, { page_no: 'invalid' }] },
] } }), [1, 2, 3])
assert.deepEqual(sourceProvenancePages({ doclingMeta: { doc_items: [{ prov: [{ page_no: 2 }] }] } }), [2])
