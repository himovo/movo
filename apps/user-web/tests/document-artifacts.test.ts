import assert from 'node:assert/strict'
import test from 'node:test'
import { artifactAccessError } from '../src/components/chat/artifactAccessError'
import { setLocale, getLocale } from '../src/composables/i18n'
import { findMarkdownDocument, upsertDocumentEverywhere } from '../src/components/chat/documentArtifacts'
import type { DocumentInfo } from '../src/components/chat/types'
import { ensureMessageExecutionV3, reconcileMessageExecutionSnapshot } from '../src/features/execution-v3/stores/messageExecution'
import { artifactReferences } from '../src/components/chat/artifactReferences'

test('replacing an exported document updates the existing message and artifact', () => {
  const previous: DocumentInfo = { id: 'doc-1', type: 'docx', url: '/old', filename: 'report.docx' }
  const next: DocumentInfo = { ...previous, url: '/new', signed_url: '/signed' }
  const message = { documents: [previous] }
  ensureMessageExecutionV3(message)
  upsertDocumentEverywhere(message, previous, next)
  assert.equal(message.documents.length, 1)
  assert.equal(message.documents[0].url, '/new')
  const artifacts = ensureMessageExecutionV3(message).state.artifacts
  assert.equal(artifacts.length, 1)
  assert.equal(artifacts[0].url, '/new')
})

test('markdown stays in message documents without duplicating a delivery artifact', () => {
  const markdown: DocumentInfo = { id: 'markdown-1', type: 'md', url: '/report.md' }
  const message = { documents: [] as DocumentInfo[] }
  ensureMessageExecutionV3(message)
  upsertDocumentEverywhere(message, null, markdown)
  assert.deepEqual(findMarkdownDocument(message), markdown)
  assert.equal(ensureMessageExecutionV3(message).state.artifacts.length, 0)
})

test('persisted plugin outputs join existing tool artifacts after a live snapshot', () => {
  const message = { documents: [] as DocumentInfo[] }
  const store = ensureMessageExecutionV3(message)
  store.applyEvent({
    v: 3, event_id: 'existing-artifact', id: 'existing-artifact', ts: 1,
    type: 'item.completed', item_kind: 'artifact', item_id: 'existing-artifact', revision: 1,
    payload: { object_path: 'alice/first.xlsx', filename: 'first.xlsx' },
  })
  message.documents = [{ type: 'docx', object_path: 'alice/report.docx', filename: 'report.docx' }]
  reconcileMessageExecutionSnapshot(message)
  reconcileMessageExecutionSnapshot(message)
  assert.deepEqual(store.state.artifacts.map((artifact) => artifact.filename), ['first.xlsx', 'report.docx'])
})

test('delivered HTML resolves by unique filename and exact path', () => {
  const first = { id: 'first', ts: 1, kind: 'html', filename: 'report.html', object_path: 'user/first/report.html' }
  assert.equal(artifactReferences([first])['report.html'], first.object_path)
  const second = { id: 'second', ts: 2, kind: 'html', filename: 'report.html', object_path: 'user/second/report.html' }
  const references = artifactReferences([first, second])
  assert.equal(references['report.html'], undefined)
  assert.equal(references[first.object_path], first.object_path)
  assert.equal(references[second.object_path], second.object_path)
})

test('local file failures display localized guidance without IPC details', () => {
  const previous = getLocale()
  try {
    for (const locale of ['en', 'zh']) {
      setLocale(locale)
      const results = [
        'Local artifacts are only available in the desktop app',
        'ARTIFACT_DEVICE', 'ARTIFACT_DENIED', 'ARTIFACT_AMBIGUOUS', 'ENOENT', 'unknown',
      ].map(code =>
        artifactAccessError(new Error("Error invoking remote method 'desktop:dsh-native-presented-file-open': " + code + ': private-id')))
      assert.equal(new Set(results).size, results.length)
      for (const result of results) {
        assert.doesNotMatch(result, /private-id|desktop:|artifactAccess\.|ARTIFACT_/)
        assert.equal(/[\u4e00-\u9fff]/.test(result), locale === 'zh')
      }
    }
  } finally { setLocale(previous) }
})
