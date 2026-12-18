import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { GitBranchService } from './git_branch_service'

async function repository(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'askai-git-branches-'))
  execFileSync('git', ['init', '-q'], { cwd: root })
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: root })
  execFileSync('git', ['config', 'user.name', 'ASKAI Test'], { cwd: root })
  await writeFile(join(root, 'README.md'), 'base\n')
  execFileSync('git', ['add', '.'], { cwd: root })
  execFileSync('git', ['commit', '-qm', 'base'], { cwd: root })
  return root
}

test('discovers local branches and switches only when the project is clean', async () => {
  const root = await repository()
  const service = new GitBranchService()
  execFileSync('git', ['branch', 'feature/one'], { cwd: root })
  const before = await service.inspect(root)
  const feature = before.branches.find(item => item.fullRef === 'refs/heads/feature/one')
  assert.ok(feature)
  const after = await service.switchTo(root, feature.fullRef)
  assert.equal(after.currentBranch, 'feature/one')

  await writeFile(join(root, 'README.md'), 'dirty\n')
  await assert.rejects(service.switchTo(root, `refs/heads/${before.currentBranch}`), /Commit or stash local changes/)
  assert.equal((await service.inspect(root)).currentBranch, 'feature/one')
})

test('creates a user-named branch and rejects invalid names through Git validation', async () => {
  const root = await repository()
  const service = new GitBranchService()
  const created = await service.create(root, 'feature/new-flow')
  assert.equal(created.currentBranch, 'feature/new-flow')
  await assert.rejects(service.createAtHead(root, 'bad..name'))
})


test('rejects invalid HEAD output before exposing optional Git metadata', async () => {
  for (const output of ['', 'HEAD', 'fatal: not a git repository', 'warning: startup\n' + 'a'.repeat(40)]) {
    const service = new GitBranchService(async () => output)
    await assert.rejects(service.inspect('workspace'), /invalid commit/)
  }
})

test('accepts Windows line endings and SHA-256 commit identities', async () => {
  for (const commit of ['a'.repeat(40), 'B'.repeat(64)]) {
    const service = new GitBranchService(async (_root, args) => {
      if (args[0] === 'rev-parse') return commit + '\r\n'
      if (args[0] === 'branch') return 'main\r\n'
      return ''
    })
    const snapshot = await service.inspect('workspace')
    assert.equal(snapshot.headCommit, commit)
    assert.equal(snapshot.currentBranch, 'main')
  }
})
