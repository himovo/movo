import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { KernelRuntime } from '../src/kernel-runtime.mjs'
import { approvedTarget, resumeSelection, executionHostRows, requireLocalHistory, validateSelection } from '../src/desktop-native/execution-host.mjs'

const config = { alias: 'fixture', cwd: '/workspace', fingerprint: 'SHA256:' + 'a'.repeat(43) }
const raw = JSON.stringify(config)

test('SSH is opt-in and cannot be selected by the model or inherited', () => {
  assert.equal(approvedTarget('tenant:fixture', raw), undefined)
  assert.deepEqual(executionHostRows(undefined), [])
  const target = approvedTarget('desktop:test', raw)
  assert.throws(() => approvedTarget('desktop:test', raw.replace('fixture', '-option')))
  assert.throws(() => validateSelection(target, config, 'code'))
  const request = { ...config, confirmInstallation: true }
  assert.throws(() => validateSelection(target, request, 'askai-enterprise'))
  assert.throws(() => validateSelection(target, { ...request, cwd: '/' }, 'code'))
  assert.deepEqual(validateSelection(target, request, 'code'), { host: 'ssh-fixture', cwd: '/workspace' })
  const events = [{ type: 'workspace-root/change', data: { host: { id: target.host, cwd: target.cwd } } }]
  assert.throws(() => resumeSelection(events, target, undefined, 'code'))
  assert.equal(resumeSelection(events, target, request, 'code').host, target.host)
  assert.throws(() => requireLocalHistory([{ type: 'workspace-root/change', data: { host: {} } }]))
})

test('desktop Code mounts the upstream SSH registry without opening a connection', async () => {
  const storageRoot = await mkdtemp(join(tmpdir(), 'exec-host-'))
  const before = process.env.MOVO_DESKTOP_SSH_TARGET
  process.env.MOVO_DESKTOP_SSH_TARGET = raw
  const runtime = new KernelRuntime({ storageRoot, runtimeId: 'test', isolationKey: 'desktop:test', profileVersion: 'test' })
  try {
    await runtime.start()
    const workspace = await runtime.createWorkspace({ path: storageRoot, title: 'Test' })
    const spec = { workspaceId: workspace.workspaceId, presetId: 'code' }
    await assert.rejects(runtime.createSession({ ...spec, sessionId: 'denied', executionHost: config }), /confirmation/)
    const local = await runtime.createSession({ ...spec, sessionId: 'local' })
    assert.equal(local.executionHost, null)
    assert.ok(local.capabilityTools.includes('read'))
    assert.ok(!local.capabilityTools.some(name => ['change_host', 'list_host', 'cua', 'cua_run_code'].includes(name)))
  } finally {
    if (before === undefined) delete process.env.MOVO_DESKTOP_SSH_TARGET
    else process.env.MOVO_DESKTOP_SSH_TARGET = before
    await runtime.dispose()
    await rm(storageRoot, { recursive: true, force: true })
  }
})
