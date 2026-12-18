import assert from 'node:assert/strict'
import { ref } from 'vue'
import { createUserBoundProjects } from '../src/composables/code/projectSnapshotState'
const deferred = <T>() => {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
const project = { workspace_id: 'one', title: 'Project', worktree: false, created_at: '1', updated_at: '2' }
const workspace = { ...project, path: '/project', status: 'ok' as const, session_ids: [] }
const token = ref('a')
let identity = 'a'
let bindings = deferred<typeof project[]>()
let local = deferred<typeof workspace[]>()
const sessions = ref<import('../src/api/sessions').SessionSummary[]>([])
let calls = 0
const state = createUserBoundProjects({ authToken: token, canUseCode: ref(true), localWorkspacePicker: true,
  identity: () => identity, sessions, fallbackTitle: id => id,
}, { bindings: () => { calls++; return bindings.promise }, workspaces: () => local.promise, timeoutMs: 10 })
const flush = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve() }
const first = state.refresh()
await flush()
bindings.resolve([project])
await flush()
assert.equal(state.bindings.value.length, 1, 'bindings publish before local Runtime is ready')
await first
assert.equal(state.loading.value, false)
local.resolve([workspace])
await flush()
assert.equal(state.workspaces.value[0]?.path, '/project', 'late success remains usable')
bindings = deferred(); local = deferred()
const retry = state.refresh()
await flush()
assert.equal(state.workspaces.value[0]?.path, '/project', 'refresh retains current projects')
await state.refresh()
assert.equal(calls, 2, 'concurrent requests are deduplicated')
bindings.reject(new Error('offline')); local.reject(new Error('offline'))
await retry
assert.equal(state.workspaces.value[0]?.path, '/project', 'outage retains same-account snapshot')
bindings = deferred(); local = deferred()
const stale = state.refresh()
await flush()
const oldBindings = bindings; const oldLocal = local
identity = 'b'; token.value = 'b'
bindings = deferred(); local = deferred()
const next = state.refresh()
await flush()
assert.equal(state.workspaces.value.length, 0, 'account switch clears previous projects')
oldBindings.resolve([project]); oldLocal.resolve([workspace])
await stale
assert.equal(state.workspaces.value.length, 0, 'old account results are ignored')
bindings.resolve([]); local.resolve([workspace])
await next
assert.equal(state.workspaces.value.length, 0, 'local presence is not authorization')
sessions.value = [{ code_project: { workspace_id: 'one' }, updated_at: '2' } as import('../src/api/sessions').SessionSummary]
state.reconcileSessions()
assert.equal(state.workspaces.value[0]?.path, '/project', 'late session uses the existing local snapshot')
sessions.value = []
state.reconcileSessions()
assert.equal(state.workspaces.value.length, 0)
console.log('Project loading timeout, concurrency, retention and account isolation checks passed')

bindings = deferred(); local = deferred()
const expired = state.refresh()
await flush()
const expiredBindings = bindings; const expiredLocal = local
await expired
bindings = deferred(); local = deferred()
const current = state.refresh()
await flush()
bindings.resolve([project]); local.resolve([workspace])
await current
expiredBindings.resolve([]); expiredLocal.resolve([])
await flush()
assert.equal(state.workspaces.value[0]?.path, '/project', 'an expired older request cannot erase the newer snapshot')

bindings = deferred(); local = deferred()
const slowCloud = state.refresh()
await flush()
local.resolve([workspace])
await slowCloud
bindings.resolve([project])
await flush()
assert.equal(state.bindings.value.length, 1, 'late control-plane success also publishes without another refresh')
state.clear()
assert.equal(state.workspaces.value.length, 0)
console.log('Timeout retry ordering and late cloud recovery checks passed')

const pendingBindings = deferred<typeof project[]>()
const pendingLocal = deferred<typeof workspace[]>()
let removalReads = 0
const removalState = createUserBoundProjects({ authToken: ref('a'), canUseCode: ref(true), localWorkspacePicker: true,
  identity: () => 'a', sessions: ref([]), fallbackTitle: id => id,
}, { bindings: () => ++removalReads === 1 ? Promise.resolve([project]) : pendingBindings.promise, workspaces: () => removalReads === 1 ? Promise.resolve([workspace]) : pendingLocal.promise })
await removalState.refresh()
const beforeRemoval = removalState.refresh()
await flush()
removalState.markRemoved('one')
pendingBindings.resolve([project]); pendingLocal.resolve([workspace])
await beforeRemoval
assert.equal(removalState.workspaces.value.length, 0, 'late list responses cannot resurrect a removed project')
assert.equal(removalState.bindings.value[0].removed, true)
assert.equal(removalState.titles.value.one, 'Project', 'archived conversations retain their project title')
