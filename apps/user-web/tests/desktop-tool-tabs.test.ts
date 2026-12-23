import { presentedTextKind, resolveArtifactKind } from '../src/features/execution-v3/domain/artifactKind'
import './browser-tab-availability.test'
import assert from 'node:assert/strict'
import { ref } from 'vue'
import { useDesktopToolTabs } from '../src/composables/desktop/useDesktopToolTabs'

for (const filename of ['report.HTML', 'index.htm', 'page.html']) {
  assert.equal(resolveArtifactKind({ filename }), 'html')
  assert.equal(presentedTextKind(filename), 'html')
}
for (const filename of ['report.html.ts', 'data.xml', 'test.js', 'page.html.txt']) {
  assert.equal(presentedTextKind(filename), 'code')
}

const scope = ref('chat-a')
const workspace = useDesktopToolTabs({
  getScopeKey: () => scope.value,
  getLocale: () => 'zh',
  isAvailable: () => true,
})

workspace.open('terminal')
workspace.open('terminal')
assert.deepEqual(workspace.tabs.value.map(tab => tab.title), ['终端 1', '终端 2'])
assert.equal(workspace.activeKind.value, 'terminal')

workspace.openFile('src/App.vue')
workspace.openFile('src/App.vue')
assert.equal(workspace.tabs.value.filter(tab => tab.kind === 'file').length, 1, 'same file reuses its tab')

workspace.openDiff('src/App.vue')
workspace.openDiff('src/App.vue', { task_id: 'task-1', session_id: 'session-a', created_at: 0, files: [], additions: 0, deletions: 0, undo_available: false, undone: false })
assert.equal(workspace.tabs.value.filter(tab => tab.kind === 'diff').length, 2, 'workspace and task diffs remain independent')

workspace.openPreview({ type: 'html', filename: 'first.html', url: '', object_path: 'outputs/first.html' })
workspace.openPreview({ type: 'html', filename: 'second.html', url: '', object_path: 'outputs/second.html' })
workspace.openPreview({ type: 'html', filename: 'first.html', url: '', object_path: 'outputs/first.html' })
assert.equal(workspace.tabs.value.filter(tab => tab.kind === 'preview').length, 2, 'each delivered file has one reusable preview tab')
assert.equal(workspace.activeKind.value, 'preview')
workspace.open('browser')
assert.equal(workspace.activeKind.value, 'browser', 'browser remains available while previews are open')

const chatATabs = workspace.tabs.value
scope.value = 'chat-b'
assert.equal(workspace.tabs.value.length, 0, 'a new conversation starts with an empty workspace')
workspace.open('files')
assert.equal(workspace.tabs.value[0].kind, 'files')

scope.value = 'chat-a'
assert.equal(workspace.tabs.value.length, chatATabs.length, 'switching back restores the conversation workspace')
const firstTerminal = workspace.tabs.value.find(tab => tab.title === '终端 1')!
workspace.close(firstTerminal.id)
assert.equal(workspace.tabs.value.some(tab => tab.id === firstTerminal.id), false)

workspace.openSide({ id: 'one', title: 'Branch 1' })
const file = { type: 'html', filename: 'same.html', url: '', object_path: 'outputs/same.html' } as const
workspace.openPreview(file, 'main')
workspace.openPreview(file, 'one')
assert.equal(workspace.activeTab.value?.resource?.previewSessionId, 'one')
assert.equal(workspace.tabs.value.filter(tab => tab.title === file.filename).length, 2)
workspace.close(workspace.active.value!)
assert.equal(workspace.activeTab.value?.resource?.previewSessionId, 'main')
workspace.close(workspace.active.value!)
assert.equal(workspace.active.value, 'side:one')
workspace.openSide({ id: 'two', title: 'Branch 2' })
workspace.openSide({ id: 'one', title: 'Branch 1' })
workspace.pruneUnavailable()
assert.equal(workspace.active.value, 'side:one')
assert.equal(workspace.tabs.value.filter(tab => tab.kind === 'side').length, 2)
scope.value = 'chat-b'
assert.equal(workspace.tabs.value.some(tab => tab.kind === 'side'), false)
scope.value = 'chat-a'
workspace.close('side:one')
assert.equal(workspace.active.value, 'side:two')
workspace.select('browser')
assert.equal(workspace.activeKind.value, 'browser')
console.log('desktop tool tabs tests passed')
