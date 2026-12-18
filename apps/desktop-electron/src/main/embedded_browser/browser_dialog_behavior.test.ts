import assert from 'node:assert/strict'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { installBrowserDialogBehavior } from '../../preload/browser_dialog_behavior'

function environment(answers: boolean[] = [], promptText = '') {
  const calls: string[] = []
  const printEvents: string[] = []
  const listeners: Array<(event: any) => void> = []
  class FakeWindow {}
  class FakeEvent {
    constructor(readonly type: string) {}
  }
  let nativeHandler: ((event: any) => unknown) | null = null
  Object.defineProperty(FakeWindow.prototype, 'onbeforeunload', {
    get: () => nativeHandler,
    set: (handler) => { nativeHandler = handler },
  })
  const window: any = new FakeWindow()
  window.addEventListener = (_: string, handler: (event: any) => void) => listeners.push(handler)
  window.dispatchEvent = (event: { type: string }) => {
    printEvents.push(event.type)
    return true
  }
  window.__MOVO_DIALOG_REQUEST__ = (type: string) => {
    calls.push(type)
    return { accepted: answers.shift() ?? false, text: promptText }
  }
  window.__MOVO_PRINT_REQUEST__ = () => {
    printEvents.push('ipc-print')
    return { suppressed: true }
  }
  const install = () =>
    runInNewContext(`(${installBrowserDialogBehavior.toString()})()`, {
      window,
      Window: FakeWindow,
      Event: FakeEvent,
      navigator: { userActivation: { hasBeenActive: true } },
    })
  install()
  return {
    window,
    calls,
    printEvents,
    listeners,
    install,
    capture: listeners[0],
    invoke: (event: any) => nativeHandler?.(event),
  }
}

function unloadEvent() {
  return { isTrusted: true, defaultPrevented: false, preventDefault() { this.defaultPrevented = true } }
}

test('a return-only handler retains its decision across listener microtask checkpoints', async () => {
  const env = environment([true, false])
  env.window.onbeforeunload = () => 'unsaved'
  const accepted = unloadEvent()
  env.capture(accepted)
  await Promise.resolve()
  assert.equal(env.invoke(accepted), undefined)
  assert.equal(accepted.defaultPrevented, false)
  const rejected = unloadEvent()
  env.capture(rejected)
  await Promise.resolve()
  assert.equal(env.invoke(rejected), 'unsaved')
  assert.deepEqual(env.calls, ['beforeunload', 'beforeunload'])
})

test('cancellation sources in one event share exactly one decision', () => {
  const env = environment([true, false])
  const accepted: any = unloadEvent()
  env.capture(accepted)
  accepted.preventDefault()
  accepted.returnValue = 'unsaved'
  assert.equal(accepted.defaultPrevented, false)
  assert.equal(env.calls.length, 1)
  const rejected: any = unloadEvent()
  env.capture(rejected)
  rejected.returnValue = 'unsaved'
  rejected.preventDefault()
  assert.equal(rejected.defaultPrevented, true)
  assert.equal(env.calls.length, 2)
})

test('an empty legacy returnValue does not create a cancellation request', () => {
  const env = environment()
  const event: any = unloadEvent()
  env.capture(event)
  event.returnValue = ''
  assert.equal(event.defaultPrevented, false)
  assert.deepEqual(env.calls, [])
})

test('window.print suppresses blocking modal while firing beforeprint and afterprint in order', () => {
  const env = environment([true], 'frame-answer')
  env.install()
  assert.equal(env.listeners.length, 1, 're-running installBrowserDialogBehavior must be idempotent')
  assert.equal(env.window.prompt('Enter value', 'default'), 'frame-answer')
  env.window.print()
  assert.deepEqual(env.printEvents, ['beforeprint', 'ipc-print', 'afterprint'])
})
