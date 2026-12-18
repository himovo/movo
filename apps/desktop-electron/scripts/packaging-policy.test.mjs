import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { resolveMovoSource } from './movo-source.mjs'

const require = createRequire(import.meta.url)
const writeUpdateConfig = require('./write-update-config.cjs')

test('source resolves to this checkout without AskAI or a lock file', () => {
  const previous = process.env.MOVO_SOURCE_DIR
  delete process.env.MOVO_SOURCE_DIR
  try { assert.equal(resolveMovoSource(), new URL('../../..', import.meta.url).pathname.replace(/\/$/, '')) }
  finally { if (previous !== undefined) process.env.MOVO_SOURCE_DIR = previous }
})

test('packaging embeds only an explicitly selected update service', async () => {
  const root = await mkdtemp(join(tmpdir(), 'desktop-policy-'))
  const previous = process.env.MOVO_UPDATE_BASE_URL
  const context = {
    electronPlatformName: 'linux', arch: 1,
    packager: { getResourcesDir: () => root, appInfo: { updaterCacheDirName: 'test-cache' } },
  }
  try {
    delete process.env.MOVO_UPDATE_BASE_URL
    await writeUpdateConfig(context)
    await assert.rejects(readFile(join(root, 'app-update.yml')), { code: 'ENOENT' })
    process.env.MOVO_UPDATE_BASE_URL = 'https://updates.example.test/desktop/'
    await writeUpdateConfig(context)
    const config = await readFile(join(root, 'app-update.yml'), 'utf8')
    assert.match(config, /https:\/\/updates.example.test\/desktop\/linux\/x64/)
    assert.doesNotMatch(config, /aliyuncs|MOVO_NOTARY/)
    delete process.env.MOVO_UPDATE_BASE_URL
    await writeUpdateConfig(context)
    await assert.rejects(readFile(join(root, 'app-update.yml')), { code: 'ENOENT' })
  } finally {
    if (previous === undefined) delete process.env.MOVO_UPDATE_BASE_URL
    else process.env.MOVO_UPDATE_BASE_URL = previous
    await rm(root, { recursive: true, force: true })
  }
})
