import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { SessionSandboxRegistry } from './session_sandbox_dir'

test('downloads and aliases resolve to the live runtime workspace', () => {
  const root = mkdtempSync(join(tmpdir(), 'native-workspace-'))
  try {
    const storage = join(root, 'storage')
    const workspace = join(storage, 'profile', 'session')
    mkdirSync(workspace, { recursive: true })
    const registry = new SessionSandboxRegistry(join(root, 'legacy'), storage)
    registry.bindWorkingDirectory('dsh-native-a', workspace)
    registry.bindConversation('dsh-native-a', 'conversation-a')
    assert.equal(registry.downloadsDir('dsh-native-a'), join(realpathSync(workspace), 'downloads'))
    assert.equal(registry.downloadsDir('conversation-a'), join(realpathSync(workspace), 'downloads'))
    assert.notEqual(registry.downloadsDir('dsh-native-b'), join(realpathSync(workspace), 'downloads'))
    registry.clear()
    assert.notEqual(registry.downloadsDir('conversation-a'), join(realpathSync(workspace), 'downloads'))
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('workspace binding rejects outside paths and symlink escapes', () => {
  const root = mkdtempSync(join(tmpdir(), 'native-workspace-'))
  try {
    const storage = join(root, 'storage')
    const outside = join(root, 'outside')
    mkdirSync(storage); mkdirSync(outside)
    symlinkSync(outside, join(storage, 'escape'), process.platform === 'win32' ? 'junction' : 'dir')
    const registry = new SessionSandboxRegistry(join(root, 'legacy'), storage)
    for (const path of [outside, join(storage, 'escape'), storage, '../outside']) {
      assert.throws(() => registry.bindWorkingDirectory('dsh-native-a', path))
    }
  } finally { rmSync(root, { recursive: true, force: true }) }
})
