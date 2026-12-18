import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { KernelRuntime } from '../src/kernel-runtime.mjs'
import { withModelServer, modelProfile, ndjson, requestBody, sendText, waitFor } from './support/runtime-admission.mjs'

test('Windows input guidance only reaches the native CUA session', {
  skip: process.platform !== 'win32',
}, async () => {
  const prompts = new Map()
  await withModelServer(async (req, res) => {
    const body = await requestBody(req)
    prompts.set(body.sessionId, body.system)
    ndjson(res, [{ type: 'text-delta', text: 'done' }, { type: 'finish', reason: { kind: 'stop' } }])
  }, async base => {
    const storageRoot = await mkdtemp(join(tmpdir(), 'windows-cua-'))
    const runtime = new KernelRuntime({
      runtimeId: 'windows-cua', isolationKey: 'windows-cua', profileVersion: 'runtime-admission-v1',
      storageRoot, desktopNative: { enabled: true, enableCua: true }, modelProfile: modelProfile(base + '/model'),
    })
    try {
      await runtime.start()
      for (const sessionId of ['ordinary', 'native']) {
        const native = sessionId === 'native'
        const session = await runtime.createSession({
          sessionId, ...(native ? { presetId: 'askai-desktop-native' } : {}),
        })
        assert.equal(session.capabilityTools.includes('cua'), native)
        await sendText(runtime, sessionId, 'Check the desktop')
        await waitFor(() => runtime.events(sessionId, -1).some(e => e.nativeType === 'turn/end'), sessionId, 20000)
        const prompt = prompts.get(sessionId)
        assert.equal(prompt.includes('Windows desktop interaction:'), native)
        if (native) assert.match(prompt, /connectCua/)
      }
    } finally {
      await runtime.dispose()
      await rm(storageRoot, { recursive: true, force: true })
    }
  })
})
