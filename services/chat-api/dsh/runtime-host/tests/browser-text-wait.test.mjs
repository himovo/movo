import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { installPageTextWait } from '../src/desktop-native/browser-text-wait.mjs'

test('page close aborts pending locator wait and removes the close listener', async () => {
  const page = Object.assign(new EventEmitter(), {
    isClosed: () => false,
    frames: () => [{ locator: text => text }],
  })
  class Page { pptrPage = page }
  const Locator = { race: () => ({ setTimeout() { return this }, wait({ signal }) {
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
  } }) }
  installPageTextWait(Page, Locator)
  const pending = new Page().waitForTextOnPage(['missing'], 60000)
  page.emit('close')
  await assert.rejects(pending, /Browser target closed/)
  assert.equal(page.listenerCount('close'), 0)
})
