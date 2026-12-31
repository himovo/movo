import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { prepareManagedWorkspace } from './windows_managed_workspace'

test('managed preflight restricts unattended repair to canonical native workspaces', async t => {
  const storage = await realpath(await mkdtemp(join(tmpdir(), 'movo-managed-')))
  t.after(() => rm(storage, { recursive: true, force: true }))
  const parent = join(storage, 'a'.repeat(64), 'desktop-session-workspaces')
  const root = join(parent, 'dsh-native-test-123456789abc')
  const project = join(storage, 'project')
  const link = join(parent, 'dsh-native-link-123456789abc')
  await mkdir(root, { recursive: true })
  await mkdir(project)
  await symlink(project, link, 'junction')
  const calls: string[] = []
  const rights = async (path: string, id?: string) => {
    assert.equal(path, root)
    calls.push(id ?? 'probe')
    return id ? 'ready' : '1-2-3'
  }
  for (const path of [project, link, storage, parent, join(root, 'downloads')]) {
    assert.equal(await prepareManagedWorkspace(storage, path, rights), false)
  }
  assert.equal(await prepareManagedWorkspace(storage, root, rights), true)
  assert.deepEqual(calls, ['probe', '1-2-3'])
  for (const state of ['unsupported', 'ready', 'changed']) {
    assert.equal(await prepareManagedWorkspace(storage, root, async (_, id) => {
      assert.equal(id, undefined)
      return state
    }), state === 'ready')
  }
})
