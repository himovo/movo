import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { inspectWorkspaceFileDiff } from './git_change_inspector'

test('Git change inspector returns only the selected file diff', async () => {
  const root = await mkdtemp(join(tmpdir(), 'askai-file-diff-'))
  execFileSync('git', ['init', '-q'], { cwd: root })
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: root })
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: root })
  await writeFile(join(root, 'one.txt'), 'before one\n')
  await writeFile(join(root, 'two.txt'), 'before two\n')
  execFileSync('git', ['add', '.'], { cwd: root })
  execFileSync('git', ['commit', '-qm', 'base'], { cwd: root })
  await writeFile(join(root, 'one.txt'), 'after one\n')
  await writeFile(join(root, 'two.txt'), 'after two\n')

  const result = await inspectWorkspaceFileDiff(root, 'one.txt')
  assert.match(result.diff, /one\.txt/)
  assert.doesNotMatch(result.diff, /two\.txt/)
})
