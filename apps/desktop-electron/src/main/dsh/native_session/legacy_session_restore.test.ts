import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, rm, writeFile, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { restoreLegacyNativeSession } from './legacy_session_restore'

test('restores only the requested journal without copying locks or overwriting resumed history', async () => {
  const root = await mkdtemp(join(tmpdir(), 'native-legacy-restore-'))
  const sessionId = 'dsh-native-test'
  const source = join(root, 'a'.repeat(64), '--workspace--', sessionId)
  const target = join(root, createHash('sha256').update('stable-key').digest('hex'), '--workspace--', sessionId)
  try {
    await mkdir(source, { recursive: true })
    await writeFile(join(source, 'session.v4.jsonl'), 'original history')
    await writeFile(join(source, 'session.lock'), 'obsolete process')
    await restoreLegacyNativeSession(root, 'stable-key', sessionId)
    assert.equal(await readFile(join(target, 'session.v4.jsonl'), 'utf8'), 'original history')
    await assert.rejects(access(join(target, 'session.lock')))
    assert.equal(await readFile(join(source, 'session.v4.jsonl'), 'utf8'), 'original history')
    await writeFile(join(target, 'session.v4.jsonl'), 'continued history')
    await restoreLegacyNativeSession(root, 'stable-key', sessionId)
    assert.equal(await readFile(join(target, 'session.v4.jsonl'), 'utf8'), 'continued history')
    await assert.rejects(restoreLegacyNativeSession(root, 'stable-key', '../other'), /Invalid native session ID/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
