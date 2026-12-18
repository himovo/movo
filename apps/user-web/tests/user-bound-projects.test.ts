import assert from 'node:assert/strict'
import { availableUserProjects, boundProjectWorktree, reconcileUserBoundProjects } from '../src/composables/code/projectAuthorization'

const local = [
  { workspace_id: 'employee-project', title: 'Employee', path: '/employee', status: 'ok', session_ids: [], created_at: '1', updated_at: '3' },
  { workspace_id: 'other-user-project', title: 'Other user', path: '/other', status: 'ok', session_ids: [], created_at: '1', updated_at: '4' },
] as const

const bound = reconcileUserBoundProjects([
  { workspace_id: 'employee-project', title: 'My project', worktree: false, created_at: '1', updated_at: '3' },
], local, [], id => `Project ${id}`)
assert.deepEqual(bound.map(item => item.workspace_id), ['employee-project'])
assert.equal(bound[0].title, 'My project')
assert.equal(bound[0].path, '/employee')

const none = reconcileUserBoundProjects([], local, [], id => `Project ${id}`)
assert.deepEqual(none, [], 'a device-local Workspace alone must never become visible')

const legacyConversation = reconcileUserBoundProjects([], local, [{
  id: 'conversation', user_id: 'employee', title: 'Code', created_at: '1', updated_at: '5', message_count: 1,
  code_project: { workspace_id: 'employee-project', git_branch: 'main', worktree: false },
}], id => `Project ${id}`)
assert.deepEqual(legacyConversation.map(item => item.workspace_id), ['employee-project'])

const unavailable = reconcileUserBoundProjects([
  { workspace_id: 'remote-binding', title: 'Laptop project', worktree: true, created_at: '1', updated_at: '6' },
], local, [], id => `Project ${id}`)
assert.equal(unavailable[0].status, 'missing-dir')
assert.equal(unavailable[0].path, '')
assert.deepEqual(availableUserProjects(unavailable), [])

assert.equal(boundProjectWorktree([
  { workspace_id: 'employee-project', title: 'My project', worktree: true, created_at: '1', updated_at: '3' },
], 'employee-project'), true, 'selecting an existing project must restore its saved worktree preference')
assert.equal(boundProjectWorktree([], 'employee-project'), false)

console.log('user-bound project reconciliation tests passed')

const removedProject = { workspace_id: 'employee-project', title: 'My project', worktree: false, created_at: '1', updated_at: '7', removed: true }
assert.deepEqual(reconcileUserBoundProjects([removedProject], local, [{
  id: 'saved-history', user_id: 'employee', title: 'Code history', created_at: '1', updated_at: '5', message_count: 1,
  code_project: { workspace_id: 'employee-project', git_branch: 'main', worktree: false },
}], id => id), [], 'archived bindings must not be recreated from older conversation metadata')
assert.equal(reconcileUserBoundProjects([{ ...removedProject, removed: false }], local, [], id => id)[0].workspace_id, 'employee-project', 'adding the folder again restores its binding')
