import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { CdpTargetAdapter } from './cdp_target_adapter'
import { FakeTabTarget } from './fake_cdp_targets'
import type { TabDebuggerPort } from './types'

test('destroying a target cancels its pending CDP command without waiting for timeout', async () => {
  class PendingTarget extends FakeTabTarget {
    override debuggerPort(): TabDebuggerPort {
      const port = super.debuggerPort()
      return { ...port, sendCommand: () => new Promise(() => {}) }
    }
  }
  const target = new PendingTarget('victim')
  const adapter = new CdpTargetAdapter(target)
  await adapter.attachSession('session', () => {})
  const pending = adapter.execute('session', 'Page.navigate', { url: 'https://example.com' })
  const rejected = assert.rejects(pending, /Browser target closed/)
  await setImmediate()
  target.destroy()
  await rejected
  await assert.rejects(adapter.execute('session', 'Runtime.enable'), /Unknown CDP target session/)
})

test('renderer crash aborts in-flight CDP command immediately and allows subsequent navigation recovery', async () => {
  class RecoverableCrashTarget extends FakeTabTarget {
    hangNext = true
    cancellations = 0
    cancelPendingDialogs(): void { this.cancellations++ }
    override debuggerPort(): TabDebuggerPort {
      const port = super.debuggerPort()
      return {
        ...port,
        sendCommand: (method, params, sessionId) => {
          if (this.hangNext) {
            this.hangNext = false
            return new Promise(() => {})
          }
          return port.sendCommand(method, params, sessionId)
        },
      }
    }
  }

  const events: Array<{ sessionId: string; method: string }> = []
  const target = new RecoverableCrashTarget('crash-victim', 'https://initial.example.com')
  const adapter = new CdpTargetAdapter(target)
  await adapter.attachSession('session', (sessionId, method) => {
    events.push({ sessionId, method })
  })

  const hungEvaluate = adapter.execute('session', 'Runtime.evaluate', { expression: 'while(true){}' })
  const crashRejection = assert.rejects(hungEvaluate, /Browser renderer process exited \(oom\)/)
  await setImmediate()
  target.crashRenderer('oom')
  await crashRejection

  assert.equal(target.cancellations, 1)
  assert.deepEqual(events, [{ sessionId: 'session', method: 'Inspector.targetCrashed' }])

  const recovered = await adapter.execute('session', 'Page.navigate', { url: 'https://recovered.example.com' })
  assert.deepEqual(recovered, { frameId: 'main-frame', loaderId: 'loader-1' })
  assert.equal(target.url(), 'https://recovered.example.com')
})

test('disconnect cancels dialogs and disposal releases dialog and crash subscriptions', async () => {
  class DialogTarget extends FakeTabTarget {
    cancellations = 0
    dialogListeners = 0
    crashListeners = 0
    cancelPendingDialogs(): void { this.cancellations++ }
    onDialogEvent(): () => void {
      this.dialogListeners++
      return () => { this.dialogListeners-- }
    }
    override onRendererCrashed(): () => void {
      this.crashListeners++
      return () => { this.crashListeners-- }
    }
  }
  const target = new DialogTarget('dialog')
  const adapter = new CdpTargetAdapter(target)
  await adapter.attachSession('session', () => {})
  adapter.detachSession('session')
  assert.equal(target.cancellations, 1)
  assert.equal(target.dialogListeners, 1)
  assert.equal(target.crashListeners, 1)
  adapter.dispose()
  assert.equal(target.dialogListeners, 0)
  assert.equal(target.crashListeners, 0)
})
