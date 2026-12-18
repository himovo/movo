import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { KernelRuntime } from '../src/kernel-runtime.mjs'
import { readCompletedHistory, decodeJournal } from '../src/movo-session-handoff.mjs'
import { resolveSessionSeed } from '../src/session-seed.mjs'
import { withModelServer, ndjson, requestBody, modelProfile, sendText, waitFor } from './support/runtime-admission.mjs'

async function handoff({ pressure = false, presetId = 'code' } = {}) {
  const requests = []
  await withModelServer(async (req, res) => {
    requests.push([req.url, JSON.stringify(await requestBody(req))])
    ndjson(res, [{ type: 'text-delta', text: req.url === '/A' ? 'OLD_ANSWER' : 'SUMMARY_MARKER' }, { type: 'finish', reason: { kind: 'stop' } }])
  }, async base => {
    const storageRoot = await mkdtemp(join(tmpdir(), 'cold-profile-'))
    try {
      for (const id of ['A', 'B']) {
        const runtime = new KernelRuntime({
          runtimeId: 'runtime-' + id, isolationKey: id, profileVersion: id, storageRoot,
          modelProfile: modelProfile(base + '/' + id, {
            profileVersion: id, contextWindow: pressure && id === 'B' ? 32768 : 128000, maxOutputTokens: 4096,
            modelInstanceId: 'model-' + id, modelName: 'test-' + id,
          }),
        })
        try {
          await runtime.start()
          const sessionId = 'dsh-' + id
          const body = await resolveSessionSeed({
            readCompletedHistory: (...args) => readCompletedHistory(storageRoot, ...args),
          }, {
            sessionId, presetId, ...(id === 'B' ? {
              seedRuntimeId: 'journal:' + createHash('sha256').update('A').digest('hex'),
              seedSessionId: 'dsh-A',
            } : {}),
          })
          await runtime.createSession({ ...body, ...(presetId === 'code' ? { cwd: storageRoot } : {}) })
          const turns = id === 'B' ? ['NEW_INPUT'] : pressure
            ? Array.from({ length: 5 }, (_, i) => 'OLD_INPUT' + i + ' inventory record 7351'.repeat(1200))
            : ['OLD_INPUT']
          for (const [index, input] of turns.entries()) {
            await sendText(runtime, sessionId, input)
            await waitFor(() => runtime.events(sessionId, -1).filter(e => e.nativeType === 'turn/end').length > index, 'turn timeout', 30000)
            const end = runtime.events(sessionId, -1).filter(e => e.nativeType === 'turn/end').at(-1)
            assert.equal(end.data.reason.kind, 'completed', JSON.stringify(end.data.reason))
          }
          assert.equal(await runtime.canRetire(), true)
        } finally { await runtime.dispose() }
      }
    } finally { await rm(storageRoot, { recursive: true, force: true }) }
  })
  return requests
}

for (const presetId of ['askai-enterprise', 'code']) {
  test(`${presetId} compacts long history through the new gateway before answering`, async () => {
    const requests = await handoff({ pressure: true, presetId })
    assert.deepEqual(requests.map(([url]) => url), ['/A', '/A', '/A', '/A', '/A', '/B', '/B'])
    assert.ok(requests[5][1].includes('OLD_INPUT0'))
    assert.ok(requests[6][1].includes('SUMMARY_MARKER'))
    assert.ok(requests[6][1].includes('NEW_INPUT'))
    assert.ok(!requests[6][1].includes('OLD_INPUT0'))
  })
}

test('profile switch reads a closed runtime and sends both turns to the new model', async () => {
  const requests = await handoff()
  assert.deepEqual(requests.map(([url]) => url), ['/A', '/B'])
  for (const item of ['OLD_INPUT', 'OLD_ANSWER', 'NEW_INPUT']) assert.ok(requests[1][1].includes(item))
})

test('unfinished, mismatched or discontinuous histories fail closed', () => {
  const meta = { type: 'session', id: 'dsh-A', agentPreset: 'code' }
  const decode = (event, preset = 'code') =>
    decodeJournal([meta, event].map(value => JSON.stringify(value)).join('\n'), 'dsh-A', preset)
  assert.throws(() => decode({ type: 'turn/start', seq: 0 }), /unfinished/)
  assert.throws(() => decode({ type: 'turn/end', seq: 3 }), /Invalid/)
  assert.throws(() => decode({ type: 'turn/end', seq: 0 }, 'askai-desktop-native'), /Invalid/)
})

test('native workspace survives a trusted child handoff and rejects raw or unrelated directories', async () => {
  const { mkdir, realpath, writeFile } = await import('node:fs/promises')
  const { admitSessionBody } = await import('../src/session-admission.mjs')
  const storageRoot = await mkdtemp(join(tmpdir(), 'native-cold-'))
  const previous = process.env.MOVO_DSH_PLUGIN_CHILD
  try {
    const key = 'a'.repeat(64)
    const id = 'dsh-native-previous'
    const cwd = join(storageRoot, key, 'desktop-session-workspaces', id + '-abcdef123456')
    const presetId = 'askai-desktop-native'
    const folder = join(storageRoot, key, '--private', id)
    await mkdir(cwd, { recursive: true })
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, 'session.v4.jsonl'), JSON.stringify({ type: 'session', id, agentPreset: presetId, cwd }))
    const manager = { storageRoot, readCompletedHistory: (...args) => readCompletedHistory(storageRoot, ...args) }
    const body = await admitSessionBody({ presetId, seedRuntimeId: 'journal:' + key, seedSessionId: id }, manager)
    await assert.rejects(admitSessionBody({ cwd, presetId }, manager), /raw cwd/)
    process.env.MOVO_DSH_PLUGIN_CHILD = '1'
    const trusted = await admitSessionBody(body, manager, { trusted: true })
    assert.equal(trusted.cwd, await realpath(cwd))
    await assert.rejects(admitSessionBody({ ...body, cwd: tmpdir() }, manager, { trusted: true }), /Invalid native/)
  } finally {
    if (previous === undefined) delete process.env.MOVO_DSH_PLUGIN_CHILD
    else process.env.MOVO_DSH_PLUGIN_CHILD = previous
    await rm(storageRoot, { recursive: true, force: true })
  }
})

test('host-owned runtimes are reclaimable and retain their session journal', async () => {
  const { RuntimeManager } = await import('../src/runtime-manager.mjs')
  const storageRoot = await mkdtemp(join(tmpdir(), 'host-lease-'))
  const manager = new RuntimeManager({ storageRoot, idleMs: 1000 })
  const spec = { isolationKey: 'user-owned', profileVersion: 'fixture' }
  try {
    const runtime = await manager.create(spec)
    await runtime.createSession({ sessionId: 'dsh-preserved' })
    const later = Date.now() + 60000
    await manager.handle(runtime.runtimeId, { method: 'GET', url: '/status' }, async () => {
      await manager.sweep(later)
      assert.equal(manager.inventory().length, 1)
    })
    await manager.sweep(later)
    assert.equal(manager.inventory().length, 0)
    const next = await manager.create(spec)
    const session = await next.resumeSession('dsh-preserved')
    assert.equal(session.sessionId, 'dsh-preserved')
  } finally {
    await manager.disposeAll()
    await rm(storageRoot, { recursive: true, force: true })
  }
})
