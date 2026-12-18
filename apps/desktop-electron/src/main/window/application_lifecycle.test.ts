import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import {
  installApplicationWindowLifecycle,
  type WindowCloseEvent,
} from './application_lifecycle'

class ApplicationStub extends EventEmitter {
  emitLifecycle(event: 'activate' | 'before-quit'): void {
    this.emit(event)
  }
}

class WindowStub extends EventEmitter {
  destroyed = false
  minimized = false
  focused = 0
  hidden = 0
  restored = 0
  shown = 0

  focus(): void { this.focused += 1 }
  hide(): void { this.hidden += 1 }
  isDestroyed(): boolean { return this.destroyed }
  isMinimized(): boolean { return this.minimized }
  restore(): void { this.restored += 1; this.minimized = false }
  show(): void { this.shown += 1 }
  emitClose(event: WindowCloseEvent): void { this.emit('close', event) }
}

test('hides the main window when it is closed on macOS', () => {
  const application = new ApplicationStub()
  const window = new WindowStub()
  const lifecycle = installApplicationWindowLifecycle(application, window, 'darwin')
  let prevented = false

  window.emitClose({ preventDefault: () => { prevented = true } })

  assert.equal(prevented, true)
  assert.equal(window.hidden, 1)
  lifecycle.dispose()
})

test('restores and focuses the main window when the application is activated', () => {
  const application = new ApplicationStub()
  const window = new WindowStub()
  window.minimized = true
  const lifecycle = installApplicationWindowLifecycle(application, window, 'darwin')

  application.emitLifecycle('activate')

  assert.equal(window.restored, 1)
  assert.equal(window.shown, 1)
  assert.equal(window.focused, 1)
  lifecycle.dispose()
})

test('allows the window to close while the application is quitting', () => {
  const application = new ApplicationStub()
  const window = new WindowStub()
  const lifecycle = installApplicationWindowLifecycle(application, window, 'darwin')
  let prevented = false

  application.emitLifecycle('before-quit')
  window.emitClose({ preventDefault: () => { prevented = true } })

  assert.equal(prevented, false)
  assert.equal(window.hidden, 0)
  lifecycle.dispose()
})

test('allows the window to close normally outside macOS', () => {
  const application = new ApplicationStub()
  const window = new WindowStub()
  const lifecycle = installApplicationWindowLifecycle(application, window, 'win32')
  let prevented = false

  window.emitClose({ preventDefault: () => { prevented = true } })

  assert.equal(prevented, false)
  assert.equal(window.hidden, 0)
  lifecycle.dispose()
})
