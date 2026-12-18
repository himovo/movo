import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import { NativeDialogBridge } from './native_dialog_bridge'

test('native dialog response aborts the message box before completing exactly one callback', () => {
  const contents = new EventEmitter()
  const bridge = new NativeDialogBridge(contents)
  const calls: unknown[] = []
  contents.on('-cancel-dialogs', () => calls.push('cancel-native'))
  contents.emit('-run-dialog', { dialogType: 'confirm' }, (accepted: boolean) => calls.push(accepted))
  assert.equal(bridge.respond(false), true)
  assert.deepEqual(calls, ['cancel-native', false])
  assert.equal(bridge.respond(true), false)
  contents.emit('-run-dialog', { dialogType: 'alert' }, () => calls.push('late'))
  bridge.closed()
  assert.equal(bridge.respond(true), false)
  bridge.dispose()
  assert.equal(contents.listenerCount('-run-dialog'), 0)
})

test('manual completion wins races and detached automation retains native behavior', () => {
  const contents = new EventEmitter()
  let nativeReply: ((accepted: boolean, text: string) => void) | undefined
  const original = (_info: unknown, reply: typeof nativeReply) => { nativeReply = reply }
  contents.on('-run-dialog', original)
  let automated = true
  const bridge = new NativeDialogBridge(contents, () => automated)
  const replies: boolean[] = []
  const reply = (accepted: boolean) => replies.push(accepted)
  contents.emit('-run-dialog', { dialogType: 'confirm' }, reply)
  nativeReply!(true, '')
  assert.equal(bridge.respond(false), false)
  assert.deepEqual(replies, [true])
  automated = false
  contents.emit('-run-dialog', { dialogType: 'alert' }, reply)
  assert.equal(bridge.respond(true), false)
  nativeReply!(true, '')
  nativeReply!(false, '')
  assert.deepEqual(replies, [true, true])
  bridge.dispose()
  assert.deepEqual(contents.listeners('-run-dialog'), [original])
})
