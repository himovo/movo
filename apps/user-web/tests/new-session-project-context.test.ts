import { useAppFeatureActions } from '../src/composables/useAppFeatureActions'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { inheritedDraftProjectContext } from '../src/composables/code/draftProjectContext'
import { workspaceContextMessages } from '../src/locales/workspaceContextMessages'
import { workspaceChoiceMessages } from '../src/locales/codeWorkspaceMessages'

const workspace = {
  workspace_id: 'movo',
  title: 'movo',
  path: '/workspace/movo',
  status: 'ok',
  session_ids: [],
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-02T00:00:00Z',
  git_branch: 'main',
} as const

assert.equal(inheritedDraftProjectContext({
  workspace: null,
  worktree: false,
  sourceRef: '',
}), null, 'an ordinary conversation must create another ordinary conversation')

assert.deepEqual(inheritedDraftProjectContext({
  workspace,
  worktree: true,
  sourceRef: 'refs/heads/release',
}), {
  workspace,
  worktree: true,
  sourceRef: 'refs/heads/release',
}, 'a project conversation must inherit only its draft project configuration')

assert.equal(inheritedDraftProjectContext({
  workspace,
  worktree: false,
  sourceRef: '',
})?.sourceRef, 'refs/heads/main', 'the current project branch is the safe fallback')

const appShell = readFileSync('src/App.vue', 'utf8')
const runtime = readFileSync('src/composables/code/useDshCodeRuntime.ts', 'utf8')
const picker = readFileSync('src/components/code/WorkspaceContextPicker.vue', 'utf8')
const choiceList = readFileSync('src/components/code/WorkspaceChoiceList.vue', 'utf8')

assert.doesNotMatch(runtime, /recommendRecent|function recommend\(/, 'recent projects must never be selected implicitly')
assert.doesNotMatch(runtime, /selectDshWorkspace|async function choose\(/, 'conversation project selection must use saved bindings instead of reopening the folder picker')
let signedIn = false
const drafts: unknown[] = []
const actions = useAppFeatureActions({
  requireLogin: () => signedIn,
  startLocalSession: (settings: unknown) => drafts.push(settings),
} as unknown as Parameters<typeof useAppFeatureActions>[0])
actions.handleSidebarAction('plus')
assert.equal(drafts.length, 0)
signedIn = true
actions.handleSidebarAction('plus')
assert.deepEqual(drafts, [{ inheritCurrentProject: true }])
const startup = readFileSync('src/composables/useAppStartup.ts', 'utf8')
assert.match(appShell, /@new-session="handleSidebarAction\('plus'\)"/)
assert.match(startup, /options\.startLocalSession\(\{ shouldNavigate: options\.currentView\.value === 'chat' \}\)/)
assert.match(picker, /copy\('workspaceContext\.switchProject'\)/)
assert.match(picker, /copy\('workspaceContext\.regularChat'\)/)
assert.equal(workspaceContextMessages['workspaceContext.switchProject'].zh, '切换项目…')
assert.equal(workspaceContextMessages['workspaceContext.switchProject'].en, 'Switch project…')
assert.equal(workspaceContextMessages['workspaceContext.regularChat'].zh, '设为普通对话')
assert.equal(workspaceContextMessages['workspaceContext.regularChat'].en, 'Use regular chat')
assert.match(picker, /<WorkspaceChoiceList/)
assert.match(picker, /@select="selectWorkspace"/)
assert.match(choiceList, /copy\('chooseProject'\)/)
assert.match(choiceList, /copy\('addProject'\)/)
assert.equal(workspaceChoiceMessages.chooseProject.zh, '选择已有项目')
assert.equal(workspaceChoiceMessages.chooseProject.en, 'Choose a project')
assert.equal(workspaceChoiceMessages.addProject.zh, '添加新项目…')
assert.equal(workspaceChoiceMessages.addProject.en, 'Add a new project…')
const boundary = readFileSync('src/composables/code/useAppProjectBoundary.ts', 'utf8')
const panes = readFileSync('src/components/AppChatPanes.vue', 'utf8')
assert.match(boundary, /function selectBoundProject\(key: string, workspace: DshWorkspace\)/)
assert.match(appShell, /selectCodeWorkspace: selectBoundProject/)
assert.match(appShell, /chooseCodeWorkspace: openProjectCreate/)
assert.match(panes, /@select-code-workspace="actions\.selectCodeWorkspace\(pane\.key, \$event\)"/)
assert.match(panes, /@choose-code-workspace="actions\.chooseCodeWorkspace\(pane\.key\)"/)

console.log('new-session project context tests passed')
