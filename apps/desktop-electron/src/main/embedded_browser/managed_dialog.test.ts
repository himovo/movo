import assert from 'node:assert/strict'
import test from 'node:test'
import { ManagedDialog } from './managed_dialog'

test('dialog answers preserve empty strings, cancellation, and exactly-once ownership', () => {
  const events: string[] = []
  const replies: unknown[] = []
  const dialog = new ManagedDialog(method => events.push(method))
  const prompt = { type: 'prompt' as const, message: 'Input', defaultValue: 'default' }
  dialog.open(prompt, 'https://example.com', (accepted, text) => replies.push({ accepted, text }))
  dialog.open(prompt, 'https://other.test', (accepted, text) => replies.push({ nested: accepted, text }))
  assert.equal(dialog.respond(true, ''), true)
  assert.equal(dialog.respond(true, 'late'), false)
  assert.deepEqual(replies, [{ nested: false, text: '' }, { accepted: true, text: '' }])
  dialog.open({ type: 'beforeunload', message: '', defaultValue: '' }, 'https://example.com',
    (accepted, text) => replies.push({ accepted, text }))
  dialog.cancel()
  assert.equal(dialog.active, false)
  assert.deepEqual(replies.at(-1), { accepted: false, text: '' })
  assert.deepEqual(events, ['Page.javascriptDialogOpening', 'Page.javascriptDialogClosed',
    'Page.javascriptDialogOpening', 'Page.javascriptDialogClosed'])
})

test('an unanswered dialog expires closed and a new request can proceed', async () => {
  const replies: boolean[] = []
  const dialog = new ManagedDialog(() => {}, 5)
  const request = { type: 'prompt' as const, message: '', defaultValue: '' }
  dialog.open(request, 'https://example.com', accepted => replies.push(accepted))
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.deepEqual(replies, [false])
  assert.equal(dialog.active, false)
  dialog.open(request, 'https://example.com', accepted => replies.push(accepted))
  dialog.respond(true, 'next')
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.deepEqual(replies, [false, true])
})
