import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import {
  installApplicationShutdownCoordinator,
  type BeforeQuitEvent,
} from './application_shutdown'

class ApplicationStub extends EventEmitter {
  quitCalls = 0
  quit(): void { this.quitCalls += 1 }
  emitBeforeQuit(event: BeforeQuitEvent): void { this.emit('before-quit', event) }
}

async function flush(): Promise<void> {
  await new Promise(resolve => setImmediate(resolve))
}

test('normal quit is intercepted, cleaned once, then resumed with app.quit', async () => {
  const application = new ApplicationStub()
  let cleanupCalls = 0
  const coordinator = installApplicationShutdownCoordinator(application, async () => { cleanupCalls += 1 })
  let prevented = 0

  application.emitBeforeQuit({ preventDefault: () => { prevented += 1 } })
  application.emitBeforeQuit({ preventDefault: () => { prevented += 1 } })
  await flush()

  assert.equal(prevented, 2)
  assert.equal(cleanupCalls, 1)
  assert.equal(application.quitCalls, 1)
  coordinator.dispose()
})

test('update preparation cleans once and allows updater quit without calling app.quit', async () => {
  const application = new ApplicationStub()
  let cleanupCalls = 0
  const coordinator = installApplicationShutdownCoordinator(application, async () => { cleanupCalls += 1 })

  await coordinator.prepareForUpdate()
  let prevented = false
  application.emitBeforeQuit({ preventDefault: () => { prevented = true } })

  assert.equal(cleanupCalls, 1)
  assert.equal(prevented, false)
  assert.equal(application.quitCalls, 0)
  coordinator.dispose()
})

test('failed update cleanup remains in the app and can be retried', async () => {
  const application = new ApplicationStub()
  let cleanupCalls = 0
  const coordinator = installApplicationShutdownCoordinator(application, async () => {
    cleanupCalls += 1
    if (cleanupCalls === 1) throw new Error('cleanup failed')
  })

  await assert.rejects(coordinator.prepareForUpdate(), /cleanup failed/)
  await coordinator.prepareForUpdate()

  assert.equal(cleanupCalls, 2)
  assert.equal(application.quitCalls, 0)
  coordinator.dispose()
})

test('a stalled cleanup does not keep update installation loading forever', async () => {
  const application = new ApplicationStub()
  const errors: unknown[] = []
  const coordinator = installApplicationShutdownCoordinator(
    application,
    async () => await new Promise<void>(() => {}),
    error => errors.push(error),
    20,
  )

  await coordinator.prepareForUpdate()
  let prevented = false
  application.emitBeforeQuit({ preventDefault: () => { prevented = true } })

  assert.equal(prevented, false)
  assert.equal(application.quitCalls, 0)
  assert.match(String(errors[0]), /did not stop within 20 ms/)
  coordinator.dispose()
})

test('a stalled cleanup does not keep normal quit blocked forever', async () => {
  const application = new ApplicationStub()
  const errors: unknown[] = []
  const coordinator = installApplicationShutdownCoordinator(
    application,
    async () => await new Promise<void>(() => {}),
    error => errors.push(error),
    20,
  )

  application.emitBeforeQuit({ preventDefault: () => {} })
  await new Promise(resolve => setTimeout(resolve, 40))

  assert.equal(application.quitCalls, 1)
  assert.match(String(errors[0]), /did not stop within 20 ms/)
  coordinator.dispose()
})
