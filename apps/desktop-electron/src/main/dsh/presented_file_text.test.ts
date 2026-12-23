import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { readPresentedFileText } from './presented_file_text'

test('desktop previews read complete UTF-8 pages or reject unsupported content', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'movo-preview-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const filename = 'report.HTML'
  const path = join(dir, filename)
  const text = '<html>' + 'x'.repeat(210_000) + '<script>run()</script></html>'
  await writeFile(path, text)
  assert.deepEqual(await readPresentedFileText(path), { filename, text })
  await writeFile(path, Buffer.from([65, 0, 66]))
  await assert.rejects(readPresentedFileText(path), /not text/)
  await writeFile(path, Buffer.alloc(5 * 1024 * 1024 + 1, 65))
  await assert.rejects(readPresentedFileText(path), /too large/)
})
