import assert from 'node:assert/strict'
import { preserveTaskChanges, restoreTaskChanges } from '../src/composables/code/taskChangeHistory'
import { withoutCodeChangeArtifacts } from '../src/components/chat/codeChangeArtifacts'
import { useDesktopToolTabs } from '../src/composables/desktop/useDesktopToolTabs'
import type { DshTaskChangeSet } from '../src/platform/types'

const change = (task_id: string): DshTaskChangeSet => ({
  task_id, session_id: 'session', created_at: 0, additions: 1, deletions: 0, undone: false,
  undo_available: true, files: [{ path: 'index.html', status: 'A', additions: 1, deletions: 0, binary: false }],
})
const messages = () => ['one', 'two', 'missing', 'one'].map((message_id, i) => ({
  message_id, role: i === 3 ? 'user' : 'assistant', _codeChanges: undefined as DshTaskChangeSet | undefined,
}))
const history = messages()
restoreTaskChanges(history, 'session', [
  { ...change('two'), undone: true, undo_available: false }, change('one'), { ...change('missing'), session_id: 'other' },
])
const refreshed = messages()
preserveTaskChanges(history, refreshed)
assert.deepEqual(refreshed.map(row => row._codeChanges?.task_id), ['one', 'two', undefined, undefined])
assert.equal(refreshed[1]._codeChanges?.undone, true)
const artifacts = ['index.html', 'other.html'].map(filename => ({ filename, id: filename, ts: 0, kind: 'html' }))
assert.deepEqual(withoutCodeChangeArtifacts(artifacts, refreshed[0]._codeChanges), artifacts.slice(1))
assert.deepEqual(withoutCodeChangeArtifacts(artifacts, refreshed[2]._codeChanges), artifacts)
const panel = useDesktopToolTabs({ getScopeKey: () => 'history', isAvailable: () => false })
panel.openReview(change('one'))
panel.openReview(change('two'))
panel.openReview(change('one'), 'index.html')
panel.openDiff('workspace-only')
assert.deepEqual(panel.tabs.value.map(tab => tab.resource?.taskChanges?.task_id), ['one', 'two', 'one'])
