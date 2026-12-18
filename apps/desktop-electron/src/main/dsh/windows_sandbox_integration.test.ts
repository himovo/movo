import { mkdtemp, rmdir } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import assert from 'node:assert/strict'
import { projectRights } from './windows_project_rights'

// Opt in with a test parent on a volume where new folders lack WRITE_OWNER.
// Exercise the installed DSH, including after upgrades. Only the newly
// created, disposable child directory is ever passed to either grant.
const parent = process.env.MOVO_ACL_TEST_PARENT
test('native workspace sandbox runs Node after scoped repair or native recovery', {
  skip: process.platform !== 'win32' || !parent,
}, async () => {
  const entry = join(__dirname, '../../../../../services/chat-api/dsh/runtime-host/node_modules/@deepseek-ai/dsh-sandbox-windows-acl/lib/index.js')
  const { AclSandbox, workspaceWriteSid } = require(entry)
  const root = await mkdtemp(join(parent!, 'movo-acl-'))
  const run = async () => {
    const sandbox = new AclSandbox({ mode: 'workspace-write', writableDirs: [root], writeSid: workspaceWriteSid(root), tempDir: null })
    try {
      await sandbox.init()
      const result = await sandbox.spawn({ command: process.execPath, args: ['-p', '6*7'], cwd: root, stdio: 'pipe' }).wait()
      assert.equal(result.exitCode, 0)
      assert.equal(result.stdout.toString().trim(), '42')
    } finally {
      await sandbox.dispose()
    }
  }
  try {
    try {
      await run()
      return
    } catch (error) {
      assert.match(String(error), /Win32 5/)
    }
    const identity = await projectRights(root)
    assert.match(identity, /^\d+-\d+-\d+$/)
    assert.equal(await projectRights(root, identity + '1'), 'changed')
    assert.equal(await projectRights(root, identity), 'ready')
    assert.equal(await projectRights(root), 'ready')
    await run()
  } finally {
    await rmdir(root)
  }
})
