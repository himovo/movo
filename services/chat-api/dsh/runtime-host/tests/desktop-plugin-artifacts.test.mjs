import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { desktopArtifactKey, withDesktopArtifacts } from '../src/desktop-plugin-artifacts.mjs'

function request(id) {
  return {
    isolationKey: 'desktop:' + id, desktopTenantId: 'company',
    modelProfile: { gatewayUrl: 'https://example.test/api/model', subjectUserId: 'alice', modelName: id,
      plugins: [{ name: 'example', version: '1', spec: 'example@1', tool_names: ['read'] }] },
  }
}

test('only identical authorized plugin plans reuse artifacts across models', () => {
  const key = desktopArtifactKey(request('a'))
  assert.ok(key)
  assert.equal(key, desktopArtifactKey(request('b')))
  for (const change of [
    b => { b.desktopTenantId = 'other' },
    b => { b.modelProfile.subjectUserId = 'bob' },
    b => { b.modelProfile.gatewayUrl = 'https://other.test/api/model' },
    b => { b.modelProfile.plugins[0].tool_names = [] },
    b => { b.modelProfile.plugins[0].version = '2' },
    b => { b.modelProfile.plugins[0].archive_digest = 'updated' },
    b => { b.modelProfile.plugins = [] },
    b => { delete b.desktopTenantId },
    b => { b.isolationKey = 'server' },
  ]) {
    const body = request('a')
    change(body)
    assert.notEqual(key, desktopArtifactKey(body))
  }
})

test('parallel cold profiles install once, isolate writes and recover corrupt artifacts', async t => {
  const root = await mkdtemp(join(tmpdir(), 'desktop-cache-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  let installs = 0
  const start = id => {
    const body = request(id)
    const path = join(root, createHash('sha256').update(body.isolationKey).digest('hex'),
      'host-profile-home/profiles/askai-host')
    return withDesktopArtifacts(root, body, async () => {
      const module = join(path, 'node_modules/example.js')
      const data = await readFile(module, 'utf8').catch(() => null)
      if (data === null) {
        installs++
        await mkdir(join(path, 'node_modules'), { recursive: true })
        await writeFile(module, 'original')
        await writeFile(join(path, 'package.json'), JSON.stringify({ dependencies: { example: '1' },
          dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', 'example'] } } }))
        for (const file of ['pnpm-workspace.yaml', 'pnpm-lock.yaml', 'cordis.patch.yml']) {
          await writeFile(join(path, file), 'local')
        }
      } else {
        assert.equal(data, 'original')
        await assert.rejects(readFile(join(path, 'cordis.patch.yml')), { code: 'ENOENT' })
      }
      return module
    })
  }
  const [a, b] = await Promise.all([start('one'), start('two')])
  assert.equal(installs, 1)
  await writeFile(a, 'changed')
  assert.equal(await readFile(b, 'utf8'), 'original')
  await writeFile(join(root, 'desktop-plugin-artifacts-v1', desktopArtifactKey(request('one')),
    'node_modules/example.js'), 'corrupt')
  await start('three')
  assert.equal(installs, 2)
  await start('four')
  assert.equal(installs, 2)
})

test('failed startup never publishes and releases the per-plan queue', async t => {
  const root = await mkdtemp(join(tmpdir(), 'desktop-retry-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await assert.rejects(withDesktopArtifacts(root, request('a'), async () => { throw new Error('offline') }), /offline/)
  await assert.rejects(withDesktopArtifacts(root, request('b'), async () => { throw new Error('retry') }), /retry/)
})
