import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { KernelRuntime } from '../src/kernel-runtime.mjs'
import { modelProfile, ndjson, requestBody, sendText, waitFor, withModelServer } from './support/runtime-admission.mjs'

test('native retry repeats only the failed model request at step 22', async t => {
  const root = await mkdtemp(join(tmpdir(), 'movo-retry-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  let calls, code
  await withModelServer(async (req, res) => {
    const body = await requestBody(req)
    calls.push(body.messages)
    const n = calls.length
    if (n <= 21) return ndjson(res, [
      { type: 'tool-call', id: 'lookup-' + n, name: 'skill', arguments: JSON.stringify({ name: 'missing-' + n }) },
      { type: 'finish', reason: { kind: 'tool-calls' } },
    ])
    if (n === 22) return ndjson(res, [{ type: 'error', error: {
      code, message: 'peer closed connection without sending complete message body (incomplete chunked read)', retryable: true,
    } }])
    ndjson(res, [{ type: 'text-delta', text: 'recovered' }, { type: 'finish', reason: { kind: 'stop' } }])
  }, async url => {
    const runtime = new KernelRuntime({ runtimeId: 'retry', isolationKey: 'retry', profileVersion: 'retry',
      storageRoot: root, modelProfile: modelProfile(url) })
    try {
      await runtime.start()
      for (code of ['model_provider_failed', 'model_transport', 'model_timeout']) {
        const sessionId = 'test-' + code
        calls = []
        await runtime.createSession({ sessionId })
        await sendText(runtime, sessionId, 'check')
        const events = () => runtime.events(sessionId, -1)
        await waitFor(() => events().some(e => e.nativeType === 'turn/end'), 'turn did not finish', 60000)
        const ofType = name => events().filter(e => e.nativeType === name)
        const recovered = code !== 'model_provider_failed'
        assert.equal(ofType('turn/end').length, 1)
        assert.equal(ofType('step/start').length, 22)
        assert.equal(ofType('tool/result').length, 21)
        assert.equal(ofType('turn/end')[0].data.reason.kind, recovered ? 'completed' : 'error')
        assert.equal(ofType('assistant/attempt').length, 1)
        assert.equal(ofType('assistant/attempt')[0].data.step, 22)
        assert.equal(calls.length, recovered ? 23 : 22)
        if (calls.length === 23) assert.deepEqual(calls[21], calls[22])
      }
    } finally { await runtime.dispose() }
  })
})

test('native retries are bounded and never replay partial output', async t => {
  const root = await mkdtemp(join(tmpdir(), 'movo-retry-limit-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  let calls, partial
  await withModelServer(async (req, res) => {
    await requestBody(req)
    calls++
    const events = partial ? [{ type: 'text-delta', text: 'partial' }] : []
    events.push({ type: 'error', error: { code: 'model_transport', message: 'reset', retryable: true } })
    ndjson(res, events)
  }, async url => {
    const runtime = new KernelRuntime({ runtimeId: 'limit', isolationKey: 'limit', profileVersion: 'limit',
      storageRoot: root, modelProfile: modelProfile(url) })
    try {
      await runtime.start()
      for (partial of [true, false]) {
        const sessionId = partial ? 'partial' : 'exhausted'
        calls = 0
        await runtime.createSession({ sessionId })
        await sendText(runtime, sessionId, 'check')
        const ends = () => runtime.events(sessionId, -1).filter(e => e.nativeType === 'turn/end')
        await waitFor(() => ends().length, 'missing terminal', 60000)
        assert.equal(ends().length, 1)
        assert.equal(ends()[0].data.reason.kind, 'error')
        assert.equal(calls, partial ? 1 : 6)
      }
    } finally { await runtime.dispose() }
  })
})
