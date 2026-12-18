import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { KernelRuntime } from '../src/kernel-runtime.mjs'
import { resolveSessionSeed } from '../src/session-seed.mjs'
import { withModelServer, ndjson, requestBody, modelProfile, sendText, waitFor } from './support/runtime-admission.mjs'

test('side conversation forks a running turn, isolates its input and rejects nesting', async () => {
  const requests = []
  let release
  const pending = new Promise(resolve => { release = resolve })
  await withModelServer(async (req, res) => {
    requests.push(JSON.stringify(await requestBody(req)))
    if (requests.length === 1) await pending
    ndjson(res, [{ type: 'text-delta', text: 'answer' }, { type: 'finish', reason: { kind: 'stop' } }])
  }, async base => {
    const storageRoot = await mkdtemp(join(tmpdir(), 'side-session-'))
    const runtime = new KernelRuntime({
      runtimeId: 'runtime-side', isolationKey: 'side', profileVersion: 'test', storageRoot,
      modelProfile: modelProfile(base + '/model'),
    })
    try {
      await runtime.start()
      await runtime.createSession({ sessionId: 'parent' })
      await sendText(runtime, 'parent', 'PARENT_INPUT')
      await waitFor(() => requests.length === 1, 'parent request timeout')
      const body = await resolveSessionSeed({
        exportCompletedSeed: (_, id, side) => runtime.exportCompletedSeed(id, side),
      }, { sessionId: 'child', presetId: 'askai-enterprise', seedRuntimeId: 'runtime-side', seedSessionId: 'parent', side: true })
      await runtime.createSession(body)
      await assert.rejects(runtime.exportCompletedSeed('child', true), /Unsupported/)
      await sendText(runtime, 'child', 'CHILD_INPUT')
      await waitFor(() => requests.length === 2, 'child request timeout')
      assert.match(requests[1], /PARENT_INPUT/)
      assert.match(requests[1], /CHILD_INPUT/)
      release()
      const seed = await runtime.exportCompletedSeed('parent')
      assert.doesNotMatch(JSON.stringify(seed), /CHILD_INPUT/)
    } finally {
      release()
      await runtime.dispose()
      await rm(storageRoot, { recursive: true, force: true })
    }
  })
})

test('missing parent recovers an isolated side without importing execution events', async () => {
  const requests = []
  await withModelServer(async (req, res) => {
    requests.push(JSON.stringify(await requestBody(req)))
    ndjson(res, [{ type: 'text-delta', text: 'ok' }, { type: 'finish', reason: { kind: 'stop' } }])
  }, async base => {
    const storageRoot = await mkdtemp(join(tmpdir(), 'side-recovery-'))
    const runtime = new KernelRuntime({
      runtimeId: 'runtime-side', isolationKey: 'side', profileVersion: 'test', storageRoot,
      modelProfile: modelProfile(base + '/model'),
    })
    try {
      await runtime.start()
      const spec = { sessionId: 'child', presetId: 'askai-enterprise', seedRuntimeId: 'runtime-side',
        seedSessionId: 'missing', side: true, recoverSide: true }
      await assert.rejects(resolveSessionSeed({}, { ...spec, side: undefined }))
      await assert.rejects(resolveSessionSeed({}, { ...spec, presetId: 'code' }))
      await runtime.createSession(await resolveSessionSeed({}, spec))
      await assert.rejects(runtime.exportCompletedSeed('child', true), /Unsupported/)
      await sendText(runtime, 'child', 'RECOVERED_INPUT')
      await waitFor(() => requests.length === 1, 'recovered request timeout')
      assert.match(requests[0], /RECOVERED_INPUT/)
    } finally {
      await runtime.dispose()
      await rm(storageRoot, { recursive: true, force: true })
    }
  })
})
