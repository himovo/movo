import assert from 'node:assert/strict'
import { mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { resolvePresentedFile } from './presented_file_access'

test('opens only files recorded as presented inside the active workspace', async () => {
  const root = await mkdtemp(join(tmpdir(), 'movo-presented-'))
  const externalDir = await mkdtemp(join(tmpdir(), 'movo-external-'))
  const outside = join(externalDir, 'deck.pptx')
  const link = process.platform === 'win32' ? join(root, 'external', 'deck.pptx') : join(root, 'link.pptx')
  try {
    const file = join(root, 'deck.pptx')
    await writeFile(file, 'deck')
    await writeFile(outside, 'outside')
    if (process.platform === 'win32') await symlink(externalDir, join(root, 'external'), 'junction')
    else await symlink(outside, link)
    const event = (path: string) => [{ cursor: 8, nativeType: 'deliverables/presented', time: 8, data: { files: [{ path }] } }]
    assert.equal(await resolvePresentedFile(root, event(file), '8:0'), await realpath(file))
    await assert.rejects(resolvePresentedFile(root, event(outside), '8:0'), /escapes the active project/)
    await assert.rejects(resolvePresentedFile(root, event(link), '8:0'), /escapes the active project/)
    await assert.rejects(resolvePresentedFile(root, event(file), '8:1'), /unavailable/)
  } finally {
    await rm(externalDir, { recursive: true, force: true })
    await rm(root, { recursive: true, force: true })
  }
})
