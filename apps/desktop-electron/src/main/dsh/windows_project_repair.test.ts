import test from 'node:test'
import assert from 'node:assert/strict'
import { sandboxFailure, createProjectRepair } from './windows_project_repair'

const root = 'F:\\test (sample)'
const text = 'SetNamedSecurityInfoW failed (Win32 5): grantWrite(' + root + ')'
const event = {
  nativeType: 'tool/result', cursor: 5, time: 1,
  data: { error: { code: 'SANDBOX_PREPARATION_FAILED' }, message: { isError: true, content: [{ type: 'text', text }] } },
}

test('require a structured native failure, never tool output alone', () => {
  assert.equal(sandboxFailure(event), text)
  assert.equal(sandboxFailure({ ...event, nativeType: 'assistant/message' }), '')
  assert.equal(sandboxFailure({ ...event, data: { message: event.data.message } }), '')
  assert.equal(sandboxFailure({ ...event, data: { ...event.data, error: { code: 'other' } } }), '')
})

test('unrelated workspace, native recovery and cancellation cannot change rights', async () => {
  const calls: string[] = []
  const repair = createProjectRepair({
    async confirm() { calls.push('confirm'); return false },
    async notify() { assert.fail() },
  }, async (path, id) => {
    assert.equal(id, undefined)
    calls.push(path)
    return calls.length === 1 ? 'ready' : '1-2-3'
  })
  await repair(async () => root + '2', text)
  await repair(async () => root, text)
  await repair(async () => root, text)
  assert.deepEqual(calls, [root, root, 'confirm'])
})

test('recheck binding after consent and coalesce simultaneous requests', async () => {
  let prompts = 0
  let writes = 0
  let notices = 0
  const repair = createProjectRepair({
    async confirm() { prompts++; return true },
    async notify(path, verified) { assert.equal(path, root); assert.ok(verified); notices++ },
  }, async (path, id) => {
    if (!id) return '1-2-3'
    assert.equal(path, root)
    assert.equal(id, '1-2-3')
    writes++
    return 'ready'
  })
  let reads = 0
  await repair(async () => ++reads === 1 ? root : 'F:\\other', text)
  assert.equal(writes, 0)
  await Promise.all([repair(async () => root, text), repair(async () => root, text)])
  assert.deepEqual([prompts, writes, notices], [2, 1, 1])
})

test('preflight requests consent before the first turn without a retry notice', async () => {
  const calls: string[] = []
  const repair = createProjectRepair({
    async confirm(path, early) { assert.equal(path, root); assert.ok(early); calls.push('ask'); return true },
    async notify() { assert.fail('no command has failed') },
  }, async (_, id) => { calls.push(id ?? 'inspect'); return id ? 'ready' : '1-2-3' })
  await Promise.all([repair(async () => root), repair(async () => root)])
  assert.deepEqual(calls, ['inspect', 'ask', '1-2-3'])
})

test('declined preflight never writes or immediately prompts again on failure', async () => {
  let prompts = 0
  const repair = createProjectRepair({
    async confirm() { prompts++; return false },
    async notify() { assert.fail() },
  }, async (_, id) => { assert.equal(id, undefined); return '1-2-3' })
  await repair(async () => root)
  await repair(async () => root, text)
  assert.equal(prompts, 1)
})
