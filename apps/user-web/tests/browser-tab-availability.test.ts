import assert from 'node:assert/strict'
import { ref } from 'vue'
import { useAppDesktopTools } from '../src/composables/desktop/useAppDesktopTools'

const tools = useAppDesktopTools({
  activeChatKey: ref('chat'),
  currentView: ref('chat'),
  currentSessionId: ref('chat'),
  locale: ref('en'),
  canUseBrowser: ref(true), canUseCode: ref(true),
  codeRuntime: { stateFor: () => ({ events: [] }) } as unknown as Parameters<typeof useAppDesktopTools>[0]['codeRuntime'],
})
tools.openSideTab({ id: 'child', title: 'Side chat' })
assert.deepEqual(tools.desktopAvailableTools.value, [], 'web has no browser launcher even when enterprise policy allows automation')
tools.requestDesktopBrowser()
tools.openDesktopTool('browser')
tools.revealDesktopTool('browser')
assert.equal(tools.desktopActiveToolKind.value, 'side')
tools.openDesktopPreviewTab({ type: 'html', filename: 'demo.html', url: '', object_path: 'demo.html' }, 'child')
assert.deepEqual(tools.desktopToolTabs.value.map(tab => tab.kind), ['side', 'preview'])
console.log('Web browser availability tests passed')

import { useWorkspaceLauncher } from '../src/composables/desktop/useWorkspaceLauncher'
import type { DesktopToolLauncherKind } from '../src/components/desktop/desktopToolTabs'

const session = ref('chat')
const available = ref<DesktopToolLauncherKind[]>([])
const launcher = useWorkspaceLauncher({
  tools: available, tabs: tools.desktopToolTabs, session, key: session,
  open: tools.openDesktopTool, onError: () => assert.fail('unexpected launcher failure'),
})
assert.deepEqual(launcher.choices.value, [])
launcher.fork.value = { sessionId: 'chat', busy: ref(false), create: async () => {} }
assert.deepEqual(launcher.choices.value, ['side'])
available.value = ['browser']
assert.deepEqual(launcher.choices.value, ['side', 'browser'])
session.value = 'project'
assert.deepEqual(launcher.choices.value, ['browser'], 'never fork a previous session')
available.value = ['browser', 'terminal', 'files']
assert.deepEqual(launcher.choices.value, ['files', 'terminal', 'browser'])
available.value.push('changes')
assert.deepEqual(launcher.choices.value, ['changes', 'files', 'terminal', 'browser'])

import { reactive } from 'vue'
import { capabilities } from '../src/platform'
import type { DshCodeSession, DshWorkspace } from '../src/platform/types'

Object.assign(capabilities, { codeInspector: true, projectTerminal: true, workspaceFiles: true })
const folder = reactive({ workspace_id: 'local', path: '/project', status: 'ok' } as DshWorkspace)
const state = reactive({
  historyId: 'project', sourceRef: 'refs/heads/main', events: [], session: null as DshCodeSession | null,
})
let attempts = 0
const codeRuntime = {
  stateFor: () => state,
  async attach(key: string, id: string, model: string | undefined, prepare: boolean) {
    attempts++
    assert.deepEqual([key, id, model, prepare], ['project', 'project', undefined, true])
    await Promise.resolve()
    return state.session = { conversation_id: id, source_workspace_id: 'local', kernel_session_id: 'kernel' } as DshCodeSession
  },
} as unknown as Parameters<typeof useAppDesktopTools>[0]['codeRuntime']
const project = useAppDesktopTools({
  codeRuntime, activeChatKey: session, currentSessionId: session, currentView: ref('chat'),
  locale: ref('en'), canUseBrowser: ref(false), canUseCode: ref(true), historyFolder: () => folder,
})
folder.status = 'missing-dir'
assert.deepEqual(project.desktopAvailableTools.value, [])
folder.status = 'ok'
assert.deepEqual(project.desktopAvailableTools.value, ['changes', 'files', 'terminal'])
assert.equal(attempts, 0)
const pending = project.launchDesktopTool('terminal')
session.value = 'other'
await pending
assert.equal(project.desktopToolTabs.value.length, 0)
session.value = 'project'
assert.equal(project.desktopToolTabs.value.length, 0)
state.session = null
await project.launchDesktopTool('terminal')
await project.launchDesktopTool('files')
await project.launchDesktopTool('terminal')
assert.equal(attempts, 2)
assert.deepEqual(project.desktopToolTabs.value.map(tab => tab.kind), ['terminal', 'files', 'terminal'])
console.log('History project tool tests passed')
