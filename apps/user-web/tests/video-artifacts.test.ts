import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveArtifactPresentation } from '../src/registries/artifacts'
import { resolveArtifactKind } from '../src/features/execution-v3/domain/artifactKind'
import { useChatArtifactActions } from '../src/components/chat/useChatArtifactActions'

for (const kind of ['mp4', 'mov', 'm4v', 'webm']) {
  test(kind + ' opens in the authorized preview panel', () => {
    const artifact = {
      id: 'v',
      ts: 1,
      kind: 'generic',
      filename: 'clip.' + kind,
      object_path: 'user/clip.' + kind,
    }
    assert.equal(resolveArtifactKind(artifact), kind)
    assert.deepEqual(resolveArtifactPresentation(artifact).actions, ['preview', 'download'])
    const seen: string[] = []
    const actions = useChatArtifactActions({
      downloadDocument: () => seen.push('download'),
      openFilePreview: (doc) => seen.push(doc.type),
      openDocumentEditor: assert.fail,
      openPresentationEditor: assert.fail,
      confirmPresentationPreview: assert.fail,
      openHtmlPreview: assert.fail,
    })
    actions.onArtifactOpen(artifact, { role: 'assistant', content: '' }, 0)
    assert.deepEqual(seen, [kind])
  })
}
