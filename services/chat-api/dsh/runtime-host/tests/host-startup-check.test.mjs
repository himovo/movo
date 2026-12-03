import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { RuntimeHttpServer } from '../src/runtime-http-server.mjs'
import { RuntimeManager } from '../src/runtime-manager.mjs'
import { KernelRuntime } from '../src/kernel-runtime.mjs'

test('Host readiness performs no disposable Runtime initialization; failed real creation can retry', async () => {
  const root = await mkdtemp(join(tmpdir(), 'movo-light-start-'))
  const originalStart = KernelRuntime.prototype.start
  const originalDispose = KernelRuntime.prototype.dispose
  let starts = 0
  let disposals = 0
  let release
  const gate = new Promise(resolve => { release = resolve })
  KernelRuntime.prototype.start = async function () {
    starts++
    await gate
    throw new Error('fixture plugin initialization failed')
  }
  KernelRuntime.prototype.dispose = async function () { disposals++ }
  const host = new RuntimeHttpServer({ storageRoot: root })
  try {
    const { port } = await host.start()
    const health = await (await fetch(`http://127.0.0.1:${port}/health`)).json()
    assert.equal(health.ok, true)
    assert.deepEqual(health.runtimes, [])
    assert.equal(starts, 0, 'Host ready must not construct a throwaway agent runtime')
    assert.deepEqual(await readdir(root), [], 'Host startup must not create random probe profiles')
    const manager = new RuntimeManager({ storageRoot: root })
    const body = { isolationKey: 'user-a', profileVersion: 'profile-a' }
    const pending = Array.from({ length: 5 }, () => manager.create(body))
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(starts, 1, 'concurrent creation shares one real initialization')
    assert.deepEqual(manager.inventory(), [], 'initializing Runtime is never advertised ready')
    release()
    const failed = await Promise.allSettled(pending)
    assert.ok(failed.every(result => result.status === 'rejected' && /fixture plugin/.test(result.reason.message)))
    assert.equal(disposals, 1)
    assert.deepEqual(manager.inventory(), [])
    KernelRuntime.prototype.start = async function () { starts++ }
    const retried = await manager.create(body)
    assert.equal(starts, 2)
    assert.equal(manager.inventory().length, 1)
    assert.equal(manager.findByIsolation('user-a'), retried)
    const other = await manager.create({ ...body, isolationKey: 'user-b' })
    assert.notEqual(other.runtimeId, retried.runtimeId)
    assert.notEqual(other.storageRoot, retried.storageRoot)
    await manager.disposeAll()
  } finally {
    await host.stop()
    KernelRuntime.prototype.start = originalStart
    KernelRuntime.prototype.dispose = originalDispose
    await rm(root, { recursive: true, force: true })
  }
})

test('Host startup rejects an unusable storage directory', async () => {
  const root = await mkdtemp(join(tmpdir(), 'movo-bad-start-'))
  const file = join(root, 'file')
  await writeFile(file, 'not a directory')
  try {
    const manager = new RuntimeManager({ storageRoot: file })
    await assert.rejects(manager.probe(), /EEXIST|ENOTDIR/)
    assert.deepEqual(manager.inventory(), [])
  } finally { await rm(root, { recursive: true, force: true }) }
})
