import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { KernelRuntime } from '../src/kernel-runtime.mjs'
import { withModelServer, ndjson, requestBody, modelProfile, sendText, waitFor } from './support/runtime-admission.mjs'
import { tryResolveRuntimeModulePath } from '../src/desktop-native/module-resolver.mjs'

test('native Office activation and Computer Use stay scoped to desktop', async () => {
  const mac = process.platform === 'darwin'
  let cuaHelperPath
  if (mac) {
    const pkg = tryResolveRuntimeModulePath('@deepseek-ai/dsh-cua-macos/package.json')
    const arch = resolve(dirname(pkg), 'native', 'bin', 'darwin-' + process.arch)
    const receipt = JSON.parse(await readFile(join(arch, 'current.json'), 'utf8'))
    cuaHelperPath = join(arch, receipt.bundle, 'DSH Computer Use.app/Contents/MacOS/dsh-cua-native')
  }
  let calls = 0
  await withModelServer(async (req, res) => {
    await requestBody(req)
    ndjson(res, calls++ === 0 ? [
      { type: 'tool-call', id: 'office', name: 'run_code', arguments: JSON.stringify({
        description: 'Load office', code: "await tools.skill({name:'office'})",
      }) },
      { type: 'finish', reason: { kind: 'tool-calls' } },
    ] : [{ type: 'text-delta', text: 'done' }, { type: 'finish', reason: { kind: 'stop' } }])
  }, async base => {
    const storageRoot = await mkdtemp(join(tmpdir(), 'office-'))
    const runtime = new KernelRuntime({
      runtimeId: 'office', isolationKey: 'office', profileVersion: 'runtime-admission-v1', storageRoot,
      desktopNative: { enabled: true, enableCua: mac, cuaHelperPath }, modelProfile: modelProfile(base + '/model'),
    })
    try {
      await runtime.start()
      const ordinary = await runtime.createSession({ sessionId: 'ordinary' })
      assert.ok(!ordinary.capabilityTools.some(name => /^(cua|document_)/.test(name)))
      const initial = await runtime.createSession({ sessionId: 'native', presetId: 'askai-desktop-native' })
      if (mac) assert.ok(initial.capabilityTools.includes('cua'))
      assert.ok(!initial.capabilityTools.includes('document_render'))
      await sendText(runtime, 'native', 'Load the Office skill')
      await waitFor(() => runtime.events('native', -1).some(e => e.nativeType === 'turn/end'), 'office timeout')
      const session = await runtime.describeLiveSession('native')
      for (const name of ['document_render', 'document_convert', 'document_recalculate']) {
        assert.ok(session.capabilityTools.includes(name), name)
      }
    } finally {
      await runtime.dispose()
      await rm(storageRoot, { recursive: true, force: true })
    }
  })
})
