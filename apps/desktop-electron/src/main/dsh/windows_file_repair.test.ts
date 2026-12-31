import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { link, mkdtemp, readFile, realpath, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { repairSelectedFile, shellAccessDenied } from './windows_file_repair'
import { projectRights } from './windows_project_rights'

test('recognize failed PowerShell writes even with isError=false', () => {
  const event = { nativeType: 'tool/result', cursor: 1, time: 1, data: { meta: { cwd: 'test' },
    message: { isError: false, content: [{type: 'text', text: 'PermissionDenied: path\n[exit code: 1]'}] } } }
  assert.ok(shellAccessDenied(event))
  assert.ok(!shellAccessDenied({ ...event, nativeType: 'assistant/message' }))
  event.data.message.content[0].text = 'PermissionDenied: path\n[exit code: 0]'
  assert.ok(!shellAccessDenied(event))
  event.data.message.content[0].text = 'FullyQualifiedErrorId : UnauthorizedAccessException\n[exit code: 0]'
  assert.ok(shellAccessDenied(event))
})

test('Windows restores only a selected, owned, protected file after confirmation', {
  skip: process.platform !== 'win32',
}, async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'movo-file-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  const file = join(root, 'existing.txt')
  const other = join(root, 'other.txt')
  const getRoot = async () => root
  const protect = (path: string) => execFileSync('icacls.exe', [path, '/inheritance:d'], { windowsHide: true })
  await writeFile(file, 'keep')
  await writeFile(other, 'other')
  protect(file)
  protect(other)
  const check = () => projectRights(file, '', true)
  assert.match(await check(), /^\d+-\d+-\d+$/)
  assert.equal(await repairSelectedFile(getRoot, file, async () => false), false)
  assert.equal(await repairSelectedFile(getRoot, join(root, '..', 'outside'), async () => true), false)
  await link(file, join(root, 'alias'))
  assert.equal(await check(), 'unsupported')
  await unlink(join(root, 'alias'))
  assert.equal(await repairSelectedFile(getRoot, file, async () => {
    await rename(file, join(root, 'old'))
    await rename(other, file)
    return true
  }), false)
  assert.match(await check(), /^\d+-\d+-\d+$/)
  assert.ok(await repairSelectedFile(getRoot, file, async () => true))
  assert.equal(await check(), 'inheriting')
  assert.equal(await readFile(file, 'utf8'), 'other')
  assert.match(await projectRights(join(root, 'old'), '', true), /^\d+-\d+-\d+$/)
})
