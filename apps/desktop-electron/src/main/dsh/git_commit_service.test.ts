import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { GitCommitService } from './git_commit_service'

async function repository(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'askai-git-commit-'))
  execFileSync('git', ['init', '-q'], { cwd: root })
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: root })
  execFileSync('git', ['config', 'user.name', 'AskAI Test'], { cwd: root })
  await writeFile(join(root, '.gitignore'), '.screens/\n')
  await writeFile(join(root, 'tracked.txt'), 'before\n')
  execFileSync('git', ['add', '.'], { cwd: root })
  execFileSync('git', ['commit', '-qm', 'base'], { cwd: root })
  return root
}

test('commits every current workspace change and returns the resulting identity', async () => {
  const root = await repository()
  await writeFile(join(root, 'tracked.txt'), 'after\n')
  await writeFile(join(root, 'added.txt'), 'new\n')
  await mkdir(join(root, '.screens', 'cprofile-m'), { recursive: true })
  await writeFile(join(root, '.screens', 'cprofile-m', 'Web Data'), 'browser cache\n')

  const result = await new GitCommitService().commitAll(root, 'Update project files')

  assert.equal(result.message, 'Update project files')
  assert.equal(result.changed_files, 2)
  assert.equal(result.commit_hash, execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim())
  assert.equal(result.short_hash, result.commit_hash.slice(0, 8))
  assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }), '')
  assert.equal(execFileSync('git', ['ls-files', '.screens'], { cwd: root, encoding: 'utf8' }), '')
  assert.equal(execFileSync('git', ['show', '--format=%s', '--no-patch', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(), 'Update project files')
})

test('rejects an empty message before staging workspace changes', async () => {
  const root = await repository()
  await writeFile(join(root, 'tracked.txt'), 'after\n')

  await assert.rejects(new GitCommitService().commitAll(root, '   '), /Commit message is required/)
  assert.equal(execFileSync('git', ['diff', '--cached', '--name-only'], { cwd: root, encoding: 'utf8' }), '')
})

test('rejects a commit when the workspace has no changes', async () => {
  const root = await repository()
  await assert.rejects(new GitCommitService().commitAll(root, 'Nothing to commit'), /no changes to commit/i)
})

test('detached Worktree creates its branch only when a changed task is committed', async () => {
  const root = await repository()
  execFileSync('git', ['checkout', '--detach', '-q'], { cwd: root })
  const service = new GitCommitService()

  await assert.rejects(service.commitAll(root, 'No changes', false, 'askai/unused'), /no changes to commit/i)
  assert.equal(execFileSync('git', ['branch', '--show-current'], { cwd: root, encoding: 'utf8' }).trim(), '')

  await writeFile(join(root, 'tracked.txt'), 'detached update\n')
  await assert.rejects(service.commitAll(root, 'Missing branch'), /Create a branch before committing/)
  const result = await service.commitAll(root, 'Keep Worktree changes', false, 'askai/kept-task')
  assert.equal(result.branch, 'askai/kept-task')
  assert.equal(execFileSync('git', ['branch', '--show-current'], { cwd: root, encoding: 'utf8' }).trim(), 'askai/kept-task')
})

test('commit and push publishes the new commit and configures a missing upstream', async () => {
  const root = await repository()
  const remote = await mkdtemp(join(tmpdir(), 'askai-git-remote-'))
  execFileSync('git', ['init', '--bare', '-q'], { cwd: remote })
  execFileSync('git', ['remote', 'add', 'origin', remote], { cwd: root })
  await writeFile(join(root, 'tracked.txt'), 'published\n')

  const result = await new GitCommitService().commitAll(root, 'Publish project update', true)

  assert.equal(result.push_error, undefined)
  assert.equal(result.push?.remote, 'origin')
  assert.equal(result.push?.commit_hash, result.commit_hash)
  assert.equal(execFileSync('git', ['rev-parse', result.branch], { cwd: remote, encoding: 'utf8' }).trim(), result.commit_hash)
})

test('a push failure preserves the successful local commit for a later retry', async () => {
  const root = await repository()
  await writeFile(join(root, 'tracked.txt'), 'local only\n')
  const service = new GitCommitService()

  const committed = await service.commitAll(root, 'Keep local commit', true)

  assert.match(committed.push_error || '', /No Git remote is configured/)
  assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(), committed.commit_hash)

  const remote = await mkdtemp(join(tmpdir(), 'askai-git-retry-'))
  execFileSync('git', ['init', '--bare', '-q'], { cwd: remote })
  execFileSync('git', ['remote', 'add', 'origin', remote], { cwd: root })
  const pushed = await service.push(root, committed.commit_hash)
  assert.equal(pushed.commit_hash, committed.commit_hash)
  assert.equal(pushed.remote, 'origin')
})

test('commits only requested literal files and preserves other staged entries', async () => {
  const root = await repository()
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
  const service = new GitCommitService()
  await writeFile(join(root, 'tracked.txt'), 'staged other file')
  git('add', 'tracked.txt')
  await writeFile(join(root, '[one].txt'), 'new')
  await assert.rejects(service.commitAll(root, 'bad', false, undefined, ['../other']), /no longer/)
  await assert.rejects(service.commitAll(root, 'none', false, undefined, []), /Select/)
  await service.commitAll(root, 'only one', false, undefined, ['[one].txt'])
  assert.equal(git('diff', '--name-only', 'HEAD~', 'HEAD'), '[one].txt')
  assert.equal(git('diff', '--cached', '--name-only'), 'tracked.txt')
})
