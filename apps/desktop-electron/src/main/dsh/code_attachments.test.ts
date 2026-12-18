import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { prepareCodeAttachments } from './code_attachments'

test('attachments stay inside the actual workspace without overwriting duplicate names', async () => {
  const root = await mkdtemp(join(tmpdir(), 'code-inputs-'))
  try {
    const files = [1, 2].map(n => ({ name: '../report with spaces.txt', mediaType: 'text/plain', data: Buffer.from(String(n)) }))
    const result = await prepareCodeAttachments(root, 'review', files)
    const records = result.text.split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line))
    assert.equal(records.length, 2)
    assert.notEqual(records[0].path, records[1].path)
    assert.equal(dirname(dirname(records[0].path)), root)
    assert.equal(await readFile(records[1].path, 'utf8'), '2')
    const retry = await prepareCodeAttachments(root, 'retry', files)
    assert.notEqual(retry.text, result.text)
    assert.equal(await readFile(records[0].path, 'utf8'), '1')
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('images are forwarded as encoded image blocks, documents remain file references', async () => {
  const root = await mkdtemp(join(tmpdir(), 'code-images-'))
  try {
    const result = await prepareCodeAttachments(root, '', [{ name: 'image.png', mediaType: 'image/png', data: Buffer.from('image') }])
    assert.deepEqual(result.images, [{ type: 'image', data: { name: 'image.png', mediaType: 'image/png', data: Buffer.from('image').toString('base64') } }])
    await assert.rejects(prepareCodeAttachments(root, '', Array(21).fill({})), /maximum 20/)
    await assert.rejects(prepareCodeAttachments(root, '', [{ name: 'bad', mediaType: '', data: 'bad' as any }]), /Invalid/)
    assert.equal((await readdir(root)).length, 1)
  } finally { await rm(root, { recursive: true, force: true }) }
})
