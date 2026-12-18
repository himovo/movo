import assert from 'node:assert/strict'
import test from 'node:test'
import { launchDownloadedUpdate } from './install_sequence'
import { installApplicationShutdownCoordinator, type BeforeQuitEvent } from '../window/application_shutdown'
import { EventEmitter } from 'node:events'

test('Windows launches the installer while the application is still running', async () => {
  const calls: string[] = []
  const started = await launchDownloadedUpdate(
    'win32',
    async () => { calls.push('shutdown') },
    () => { calls.push('installer') },
    () => false,
  )
  assert.equal(started, true)
  assert.deepEqual(calls, ['installer'])
})

test('Mac retains its existing shutdown-before-install order', async () => {
  const calls: string[] = []
  const started = await launchDownloadedUpdate(
    'darwin',
    async () => { calls.push('shutdown') },
    () => { calls.push('installer') },
    () => false,
  )
  assert.equal(started, true)
  assert.deepEqual(calls, ['shutdown', 'installer'])
})

test('a synchronous installer failure is not reported as installing', async () => {
  const started = await launchDownloadedUpdate('win32', async () => {}, () => {}, () => true)
  assert.equal(started, false)
})

test('Windows updater quit launches first, then closes services, then exits', async () => {
  class ApplicationStub extends EventEmitter {
    quit(): void { calls.push('quit') }
    requestQuit(): void {
      this.emit('before-quit', { preventDefault: () => {} } satisfies BeforeQuitEvent)
    }
  }
  const calls: string[] = []
  const application = new ApplicationStub()
  const shutdown = installApplicationShutdownCoordinator(application, async () => { calls.push('shutdown') })
  const started = await launchDownloadedUpdate(
    'win32',
    () => shutdown.prepareForUpdate(),
    () => { calls.push('installer') },
    () => false,
  )
  application.requestQuit()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(started, true)
  assert.deepEqual(calls, ['installer', 'shutdown', 'quit'])
  shutdown.dispose()
})
