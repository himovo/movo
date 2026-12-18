import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { ProjectCatalog } from './project_catalog'
import { DesktopCodeRuntime } from './desktop_code_runtime'

test('authorized catalog recovers exact IDs once, survives restarts and supports relocation', async t => {
  const root = await mkdtemp(join(tmpdir(), 'catalog-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const registry = join(root, 'storage', 'plugin-validation-homes', 'a'.repeat(64), 'host-storage')
  const path = join(root, 'source')
  await mkdir(path)
  await mkdir(registry, { recursive: true })
  await writeFile(join(registry, 'workspace.json'), JSON.stringify({
    tables: { workspaces: { original: { path }, unrelated: { path }, archived: { path } } },
  }))
  const settings = { backend_url: 'https://example.test', user_id: 'u', auth_token: 'token' }
  const bindings = [{ workspace_id: 'original', title: 'Source' }, { workspace_id: 'elsewhere', title: 'Source' },
    { workspace_id: 'archived', title: 'Source', removed: true }]
  const create = () => new ProjectCatalog(root, () => settings, async () => 'device', async () => false,
    async () => Response.json({ code: 0, data: bindings }))
  const first = create()
  const snapshot = await first.snapshot('org:u', 'token')
  assert.deepEqual(snapshot.workspaces.map(row => row.workspace_id), ['original'])
  await rm(registry, { recursive: true })
  const next = create()
  await next.snapshot('org:u', 'token')
  assert.equal((await next.require('original')).path, path)
  const moved = join(root, 'moved')
  await rename(path, moved)
  assert.equal((await next.snapshot('org:u', 'token')).workspaces[0].status, 'missing-dir')
  await assert.rejects(next.require('original'))
  await next.select(moved, 'original')
  assert.equal((await create().snapshot('org:u', 'token')).workspaces[0].path, moved)
  next.clear()
  await assert.rejects(next.require('original'))
  assert.equal((await next.snapshot('other:u', 'token')).workspaces.length, 0)
  await assert.rejects(next.snapshot('org:u', 'stale'))
})

test('listing uses no runtime and a new profile preserves the original source ID', async t => {
  const root = await mkdtemp(join(tmpdir(), 'runtime-map-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const bindings: { workspace_id: string; title: string }[] = []
  const catalog = new ProjectCatalog(root, () => ({ backend_url: 'https://example.test', user_id: 'u', auth_token: 't' }),
    async () => 'device', async () => false, async () => Response.json({ code: 0, data: bindings }))
  await assert.rejects(catalog.select(root), /PROJECT_CATALOG_NOT_READY/)
  await catalog.snapshot('org:u', 't')
  await assert.rejects(catalog.select(join(root, 'absent')), /Project folder unavailable/)
  const row = await catalog.select(root)
  await catalog.snapshot('org:u', 't')
  assert.deepEqual(catalog.list(), [])
  bindings.push({ workspace_id: row.workspace_id, title: row.title })
  let starts = 0
  const runtime = new DesktopCodeRuntime(
    { start: async () => { starts++; return { phase: 'ready' } }, connection: () => ({ generation: 1 }) } as any,
    { prepare: async () => ({ profile_version: 'new', model_instance_id: 'model', model_profile: {} }) } as any,
    { get: async () => 'device' } as any,
    { request: async (url: string, options?: any) => {
      if (url.startsWith('/v1/runtimes?')) return { runtime: null }
      if (url === '/v1/runtimes') return { runtimeId: 'r', profileVersion: 'new' }
      if (url.endsWith('/workspaces')) {
        if (!options) return { workspaces: [] }
        assert.equal(options.body.path, root)
        return { workspaceId: 'native', path: root, status: 'ok' }
      }
      if (url.endsWith('/sessions')) return options.body
      throw new Error(url)
    } } as any, undefined, undefined, undefined, undefined, undefined, catalog)
  assert.deepEqual(await runtime.listWorkspaces(), [])
  assert.equal(starts, 0)
  await assert.rejects(runtime.prewarm('unknown', 'model'), /unavailable/)
  assert.equal(starts, 0)
  await runtime.prewarm(row.workspace_id, 'model')
  await runtime.prewarm(row.workspace_id, 'model')
  assert.equal((await runtime.listWorkspaces())[0].path, root)
  const session = await runtime.createSession(row.workspace_id, 'model')
  assert.equal(starts, 1)
  runtime.clearAccountState()
  await assert.rejects(runtime.prewarm(row.workspace_id, 'model'), /unavailable/)
  assert.equal(session.source_workspace_id, row.workspace_id)
  assert.equal(session.dsh_workspace_id, 'native')
})

test('late pre-create snapshots cannot erase confirmed bindings or restore removed projects', async t => {
  const root = await mkdtemp(join(tmpdir(), 'catalog-race-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  let bindings: { workspace_id: string; removed?: boolean }[] = []
  let calls = 0
  let block: (() => Promise<void>) | undefined
  const catalog = new ProjectCatalog(root, () => ({ backend_url: 'https://example.test', user_id: 'u', auth_token: 't' }),
    async () => 'device', async () => false, async () => {
      calls++
      const response = Response.json({ code: 0, data: bindings })
      const wait = block
      block = undefined
      await wait?.()
      return response
    })
  const refresh = () => catalog.snapshot('org:u', 't')
  async function holdNextRead() {
    let release!: () => void
    let started!: () => void
    const ready = new Promise<void>(resolve => { started = resolve })
    block = () => new Promise<void>(resolve => { release = resolve; started() })
    const result = refresh()
    await ready
    return { release, result }
  }
  await refresh()
  const { workspace_id: id } = await catalog.select(root)
  await assert.rejects(catalog.require(id), /unavailable/)
  const stale = await holdNextRead()
  bindings = [{ workspace_id: id }]
  const before = calls
  const rows = await Promise.all([catalog.require(id), catalog.require(id)])
  assert.equal(calls, before + 1)
  assert.ok(rows.every(row => row.path === root))
  stale.release()
  assert.equal((await stale.result).workspaces[0].workspace_id, id)
  const beforeRemoval = await holdNextRead()
  bindings = [{ workspace_id: id, removed: true }]
  await refresh()
  beforeRemoval.release()
  assert.deepEqual((await beforeRemoval.result).workspaces, [])
  await assert.rejects(catalog.require(id), /unavailable/)
  const beforeLogout = await holdNextRead()
  catalog.clear()
  beforeLogout.release()
  await assert.rejects(beforeLogout.result, /account changed/)
  assert.deepEqual(catalog.list(), [])
})
