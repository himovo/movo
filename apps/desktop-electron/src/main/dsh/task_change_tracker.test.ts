import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { access, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { TaskChangeTracker } from './task_change_tracker'

async function repository() {
  const root = await mkdtemp(join(tmpdir(), 'askai-task-change-repo-'))
  const storage = await mkdtemp(join(tmpdir(), 'askai-task-change-store-'))
  execFileSync('git', ['init', '-q'], { cwd: root })
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: root })
  execFileSync('git', ['config', 'user.name', 'AskAI Test'], { cwd: root })
  execFileSync('git', ['config', 'core.autocrlf', 'false'], { cwd: root })
  await writeFile(join(root, '.gitignore'), '.screens/\n')
  await writeFile(join(root, 'existing.txt'), 'base\n')
  execFileSync('git', ['add', '.'], { cwd: root })
  execFileSync('git', ['commit', '-qm', 'base'], { cwd: root })
  return { root, storage }
}

test('summarizes and safely undoes only the latest Code task delta', async () => {
  const { root, storage } = await repository()
  const tracker = new TaskChangeTracker(storage)
  await writeFile(join(root, 'existing.txt'), 'user change before task\n')
  await tracker.begin('session-a', 'task-a', root)
  await writeFile(join(root, 'existing.txt'), 'agent change\nsecond line\n')
  await writeFile(join(root, 'created.txt'), 'new file\n')

  const changes = await tracker.latest('session-a', root)
  assert.equal(changes?.files.length, 2)
  assert.ok(changes?.files.some(item => item.path === 'existing.txt'))
  assert.ok(changes?.files.some(item => item.path === 'created.txt'))
  assert.ok((changes?.additions || 0) > 0)
  assert.equal(changes?.undo_available, true)
  const diff = await tracker.fileDiff('session-a', 'task-a', 'existing.txt', root)
  assert.match(diff.diff, /agent change/)
  assert.match(diff.diff, /user change before task/)

  const undone = await tracker.undo('session-a', 'task-a', root)
  assert.equal(undone.undone, true)
  assert.equal(await readFile(join(root, 'existing.txt'), 'utf8'), 'user change before task\n')
  await assert.rejects(access(join(root, 'created.txt')))
})

test('refuses undo after the user changes the workspace again', async () => {
  const { root, storage } = await repository()
  const tracker = new TaskChangeTracker(storage)
  await tracker.begin('session-b', 'task-b', root)
  await writeFile(join(root, 'existing.txt'), 'agent change\n')
  await tracker.latest('session-b', root)
  await writeFile(join(root, 'existing.txt'), 'later user edit\n')

  await assert.rejects(tracker.undo('session-b', 'task-b', root), /Workspace changed after this task/)
  assert.equal(await readFile(join(root, 'existing.txt'), 'utf8'), 'later user edit\n')
})

test('keeps a selected repository subdirectory isolated from sibling changes', async () => {
  const { root, storage } = await repository()
  await mkdir(join(root, 'selected'))
  await writeFile(join(root, 'selected', 'inside.txt'), 'base\n')
  await writeFile(join(root, 'outside.txt'), 'base\n')
  execFileSync('git', ['add', '.'], { cwd: root })
  execFileSync('git', ['commit', '-qm', 'workspace fixture'], { cwd: root })
  const tracker = new TaskChangeTracker(storage)
  await tracker.begin('session-c', 'task-c', join(root, 'selected'))
  await writeFile(join(root, 'selected', 'inside.txt'), 'task change\n')
  await writeFile(join(root, 'outside.txt'), 'unrelated change\n')

  const changes = await tracker.latest('session-c', join(root, 'selected'))
  assert.deepEqual(changes?.files.map(item => item.path), ['inside.txt'])
})

test('keeps an earlier task diff reviewable after a later task finishes', async () => {
  const { root, storage } = await repository()
  const tracker = new TaskChangeTracker(storage)
  await tracker.begin('session-d', 'task-one', root)
  await writeFile(join(root, 'existing.txt'), 'first task\n')
  await tracker.latest('session-d', root)
  await tracker.begin('session-d', 'task-two', root)
  await writeFile(join(root, 'existing.txt'), 'second task\n')
  await tracker.latest('session-d', root)

  const firstDiff = await tracker.fileDiff('session-d', 'task-one', 'existing.txt', root)
  assert.match(firstDiff.diff, /first task/)
  assert.doesNotMatch(firstDiff.diff, /second task/)
  await assert.rejects(tracker.undo('session-d', 'task-one', root), /Workspace changed after this task/)
})

test('excludes browser inspection artifacts from a task change set', async () => {
  const { root, storage } = await repository()
  const tracker = new TaskChangeTracker(storage)
  await mkdir(join(root, '.screens', 'cprofile-m', 'Default'), { recursive: true })
  await writeFile(join(root, '.screens', 'cprofile-m', 'Default', 'Web Data'), 'cache before task\n')
  await tracker.begin('session-artifacts', 'task-artifacts', root)
  await writeFile(join(root, '.screens', 'cprofile-m', 'Default', 'Web Data'), 'browser cache\n')
  await writeFile(join(root, 'actual-source.ts'), 'export const changed = true\n')

  const changes = await tracker.latest('session-artifacts', root)
  assert.deepEqual(changes?.files.map(item => item.path), ['actual-source.ts'])
  assert.equal(changes?.additions, 1)
})

test('summarizes and undoes edits in an ordinary folder without a Git repository', async () => {
  const root = await mkdtemp(join(tmpdir(), 'movo-plain-project-'))
  const storage = await mkdtemp(join(tmpdir(), 'movo-plain-project-changes-'))
  const tracker = new TaskChangeTracker(storage)
  await writeFile(join(root, 'existing.txt'), 'before\n')
  await tracker.begin('plain-session', 'plain-task', root)
  await writeFile(join(root, 'existing.txt'), 'after\n')
  await writeFile(join(root, 'new.txt'), 'created\n')

  const changes = await tracker.latest('plain-session', root)
  assert.deepEqual(changes?.files.map(item => item.path).sort(), ['existing.txt', 'new.txt'])
  assert.equal(changes?.undo_available, true)
  assert.match((await tracker.fileDiff('plain-session', 'plain-task', 'existing.txt', root)).diff, /after/)
  await tracker.undo('plain-session', 'plain-task', root)
  assert.equal(await readFile(join(root, 'existing.txt'), 'utf8'), 'before\n')
  await assert.rejects(access(join(root, 'new.txt')))
})

test('a rejected concurrent send preserves the previous task and fresh snapshots see manual changes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'movo-admission-'))
  const tracker = new TaskChangeTracker(await mkdtemp(join(tmpdir(), 'movo-admission-store-')))
  await tracker.begin('s', 'original', root)
  await writeFile(join(root, 'original.txt'), 'first')
  await tracker.begin('s', 'rejected', root, async () => false)
  assert.equal((await tracker.latest('s', root))?.task_id, 'original')
  await writeFile(join(root, 'original.txt'), 'manual')
  await tracker.begin('next', 'second', root, async () => true)
  await writeFile(join(root, 'next.txt'), 'second')
  assert.deepEqual((await tracker.latest('next', root))?.files.map(f => f.path), ['next.txt'])
  tracker.clearObjectCache()
})

test('overlapping sessions only show attributed writes and cannot undo a shared snapshot', async () => {
  const { root, storage } = await repository()
  const tracker = new TaskChangeTracker(storage)
  await tracker.begin('a', 'one', root)
  await tracker.begin('b', 'two', root)
  await writeFile(join(root, 'a.txt'), 'first')
  await writeFile(join(root, 'b.txt'), 'second')
  await writeFile(join(root, 'external.txt'), 'external')
  tracker.recordResult('a', { meta: { diffs: [{ path: join(root, 'a.txt') }] } })
  tracker.recordResult('b', { meta: { operation: 'create', path: 'b.txt' } })
  const first = await tracker.latest('a', root)
  const second = await tracker.latest('b', root)
  assert.deepEqual(first?.files.map(file => file.path), ['a.txt'])
  assert.deepEqual(second?.files.map(file => file.path), ['b.txt'])
  assert.equal(first?.undo_available, false)
  await assert.rejects(tracker.undo('a', 'one', root), /overlapping/)
  assert.equal(await readFile(join(root, 'external.txt'), 'utf8'), 'external')
})
