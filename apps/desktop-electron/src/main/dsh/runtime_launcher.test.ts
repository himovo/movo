import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { DshRuntimeLauncher } from './runtime_launcher'
import { DSH_HOST_PROTOCOL_VERSION, DSH_KERNEL_VERSION, DSH_READY_EVENT, type DshRuntimeChild, type DshRuntimeProcessFactory } from './runtime_contracts'

class FakeChild implements DshRuntimeChild {
  readonly pid = 4200
  private readonly events = new EventEmitter()
  killed = false
  onStdout(listener: (chunk: Buffer | string) => void): void { this.events.on('stdout', listener) }
  onStderr(listener: (chunk: Buffer | string) => void): void { this.events.on('stderr', listener) }
  onExit(listener: (code: number | null) => void): void { this.events.once('exit', listener) }
  kill(): void {
    if (this.killed) return
    this.killed = true
    this.events.emit('exit', 0)
  }
  ready(port: number, overrides: Record<string, unknown> = {}): void {
    this.events.emit('stdout', `${JSON.stringify({
      type: DSH_READY_EVENT, host: '127.0.0.1', port, kernel: 'dsh',
      kernelVersion: DSH_KERNEL_VERSION, protocolVersion: DSH_HOST_PROTOCOL_VERSION,
      pid: this.pid, ...overrides,
    })}\n`)
  }
  crash(code = 9): void { this.events.emit('exit', code) }
}

class FakeFactory implements DshRuntimeProcessFactory {
  readonly children: FakeChild[] = []
  constructor(private readonly readyOverrides: Record<string, unknown> = {}) {}
  spawn(): DshRuntimeChild {
    const child = new FakeChild()
    this.children.push(child)
    setImmediate(() => child.ready(41000 + this.children.length, this.readyOverrides))
    return child
  }
}

async function fixture(factory = new FakeFactory()) {
  const root = await mkdtemp(join(tmpdir(), 'askai-launcher-'))
  const launcher = new DshRuntimeLauncher({
    storageRoot: join(root, 'storage'), controlRoot: join(root, 'control'), processFactory: factory,
    restartDelaysMs: [0, 0], maxConsecutiveRestarts: 2, healthIntervalMs: 60_000,
    healthProbe: async () => ({ ok: true, kernel: 'dsh', version: DSH_KERNEL_VERSION, protocolVersion: DSH_HOST_PROTOCOL_VERSION }),
  })
  return { root, launcher, factory }
}

async function waitFor(predicate: () => boolean, timeoutMs = 1000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('timed out waiting for launcher state')
    await new Promise(resolvePromise => setTimeout(resolvePromise, 5))
  }
}

test('launcher starts an authenticated random-port Runtime and keeps the token out of public status', async () => {
  const context = await fixture()
  try {
    const status = await context.launcher.start()
    assert.equal(status.phase, 'ready')
    assert.ok(status.port && status.port > 0)
    const connection = context.launcher.connection()
    assert.match(connection?.baseUrl ?? '', /^http:\/\/127\.0\.0\.1:/)
    assert.ok((connection?.authToken.length ?? 0) >= 32)
    assert.doesNotMatch(JSON.stringify(status), new RegExp(connection?.authToken ?? 'never'))
  } finally {
    await context.launcher.stop()
    await rm(context.root, { recursive: true, force: true })
  }
})

test('unexpected Runtime exit is reported and recovered with a new generation', async () => {
  const context = await fixture()
  try {
    await context.launcher.start()
    context.factory.children[0].crash()
    await waitFor(() => context.launcher.status().phase === 'ready' && context.launcher.status().generation === 2)
    assert.equal(context.launcher.status().restart_count, 1)
    assert.equal(context.factory.children.length, 2)
  } finally {
    await context.launcher.stop()
    await rm(context.root, { recursive: true, force: true })
  }
})

test('explicit stop kills the Runtime and never restarts it', async () => {
  const context = await fixture()
  try {
    await context.launcher.start()
    await context.launcher.stop()
    assert.equal(context.factory.children[0].killed, true)
    await new Promise(resolvePromise => setTimeout(resolvePromise, 20))
    assert.equal(context.factory.children.length, 1)
    assert.equal(context.launcher.status().phase, 'stopped')
  } finally {
    await rm(context.root, { recursive: true, force: true })
  }
})

test('version handshake failure reaches an explicit failed state after bounded recovery', async () => {
  const context = await fixture(new FakeFactory({ kernelVersion: 'wrong-version' }))
  try {
    const status = await context.launcher.start()
    assert.equal(status.phase, 'failed')
    assert.match(status.last_error ?? '', /handshake failed/)
    assert.equal(context.factory.children.length, 3)
  } finally {
    await context.launcher.stop()
    await rm(context.root, { recursive: true, force: true })
  }
})
