import assert from 'node:assert/strict'
import { mkdtemp, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import test from 'node:test'
import { inspectWorkspace } from './workspace_inspector'

test('inspector reports deterministic text, binary, untracked and bounded file-tree state', async () => {
  const root = await mkdtemp(join(tmpdir(), 'askai-inspector-'))
  execFileSync('git', ['init', '-q'], { cwd: root })
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: root })
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: root })
  await writeFile(join(root, 'tracked.txt'), 'before\n')
  await writeFile(join(root, 'binary.bin'), Buffer.from([0, 1, 2, 3]))
  execFileSync('git', ['add', '.'], { cwd: root })
  execFileSync('git', ['commit', '-qm', 'base'], { cwd: root })
  await writeFile(join(root, 'tracked.txt'), 'after\nmore\n')
  await writeFile(join(root, 'binary.bin'), Buffer.from([0, 9, 2, 3]))
  await mkdir(join(root, 'src'))
  await writeFile(join(root, 'src', 'new.ts'), 'export const ok = true\n')
  await mkdir(join(root, '.screens', 'cprofile-m'), { recursive: true })
  await writeFile(join(root, '.screens', 'cprofile-m', 'Web Data'), 'browser cache\n')

  const result = await inspectWorkspace(root)
  assert.equal(result.git_available, true)
  assert.ok(result.files.some(item => item.path === 'src/new.ts'))
  assert.ok(result.changes.some(item => item.path === 'tracked.txt' && item.additions === 2))
  assert.ok(result.changes.some(item => item.path === 'binary.bin' && item.binary))
  assert.ok(result.changes.some(item => item.path === 'src/new.ts' && item.status === '??'))
  assert.ok(!result.changes.some(item => item.path.startsWith('.screens/')))
  assert.match(result.diff, /tracked\.txt/)
  assert.doesNotMatch(result.files.map(item => item.path).join('\n'), /^\.screens\//m)
  assert.doesNotMatch(result.files.map(item => item.path).join('\n'), /^\.git\//m)
})

test('inspector supports a non-git Workspace without turning it into a code executor', async () => {
  const root = await mkdtemp(join(tmpdir(), 'askai-folder-'))
  await writeFile(join(root, 'README.md'), '# folder\n')
  const result = await inspectWorkspace(root)
  assert.equal(result.git_available, false)
  assert.deepEqual(result.changes, [])
  assert.ok(result.files.some(item => item.path === 'README.md'))
})
