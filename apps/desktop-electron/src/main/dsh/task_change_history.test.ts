import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { DesktopCodeRuntime } from './desktop_code_runtime'
import { TaskChangeTracker } from './task_change_tracker'

test('history restores each saved task and permits review without attaching a runtime', async t => {
  const root = await mkdtemp(join(tmpdir(), 'review-root-'))
  const storage = await mkdtemp(join(tmpdir(), 'review-storage-'))
  t.after(async () => {
    for (const folder of [root, storage]) await rm(folder, { recursive: true, force: true })
  })
  const tracker = new TaskChangeTracker(storage)
  for (const id of ['one', 'two']) {
    await tracker.begin('session', id, root)
    await writeFile(join(root, 'index.html'), id)
    await tracker.latest('session', root)
  }
  let allowed = true
  const binding = { preset_id: 'code', conversation_id: 'chat', kernel_session_id: 'session', source_workspace_id: 'workspace' }
  const fresh = new TaskChangeTracker(storage)
  const runtime = new DesktopCodeRuntime({} as any, {} as any, {} as any, {} as any,
    { resolve: async () => allowed ? binding : null, assertCodeAccess: async () => {} } as any,
    undefined, undefined, fresh, undefined, { clear: () => {}, require: async () => ({ path: root }) } as any)
  const saved = await runtime.codeHistory('chat', ['one', 'missing', 'two', 'one'])
  assert.deepEqual(saved?.changes.map(row => row.task_id), ['one', 'two'])
  assert.equal('patch_file' in saved!.changes[0], false)
  assert.deepEqual(await fresh.history('other', ['one']), [])
  assert.equal(await runtime.codeHistory('other', ['one']), null)
  assert.match((await runtime.taskFileDiff('session', 'one', 'index.html')).diff, /\+one/)
  await assert.rejects(runtime.undoTaskChanges('session', 'one'), /Workspace changed/)
  await runtime.undoTaskChanges('session', 'two')
  assert.equal((await fresh.history('session', ['two']))[0].undone, true)
  allowed = false
  await assert.rejects(runtime.taskFileDiff('session', 'one', 'index.html'))
  runtime.clearAccountState()
  allowed = true
  await assert.rejects(runtime.taskFileDiff('session', 'one', 'index.html'))
})
