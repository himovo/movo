import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'

import { installWindowsSingleInstanceGuard } from './single_instance'

class ApplicationStub extends EventEmitter {
  lockAvailable = true
  lockRequests = 0
  quits = 0
  requestSingleInstanceLock(): boolean { this.lockRequests += 1; return this.lockAvailable }
  quit(): void { this.quits += 1 }
}

class WindowStub {
  destroyed = false
  minimized = false
  focused = 0
  restored = 0
  shown = 0
  focus(): void { this.focused += 1 }
  isDestroyed(): boolean { return this.destroyed }
  isMinimized(): boolean { return this.minimized }
  restore(): void { this.restored += 1; this.minimized = false }
  show(): void { this.shown += 1 }
}

test('a second Windows instance exits before creating a window', () => {
  const application = new ApplicationStub()
  application.lockAvailable = false

  const guard = installWindowsSingleInstanceGuard(application, () => null, 'win32')

  assert.equal(guard.acquired, false)
  assert.equal(application.lockRequests, 1)
  assert.equal(application.quits, 1)
})

test('a second Windows launch focuses the primary window', () => {
  const application = new ApplicationStub()
  const window = new WindowStub()
  window.minimized = true
  const guard = installWindowsSingleInstanceGuard(application, () => window, 'win32')

  application.emit('second-instance')

  assert.equal(guard.acquired, true)
  assert.equal(window.restored, 1)
  assert.equal(window.shown, 1)
  assert.equal(window.focused, 1)
  guard.dispose()
})

test('macOS startup remains outside the Windows-only guard', () => {
  const application = new ApplicationStub()
  const guard = installWindowsSingleInstanceGuard(application, () => null, 'darwin')

  assert.equal(guard.acquired, true)
  assert.equal(application.lockRequests, 0)
  assert.equal(application.quits, 0)
})
