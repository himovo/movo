import assert from 'node:assert/strict'
import test from 'node:test'
import { installEmptyBrowserFill } from '../src/desktop-native/browser-empty-fill.mjs'

test('empty fill selects the eventful path and preserves execution options', async () => {
  const calls = []
  class Locator {
    fill(value, options) { calls.push({ receiver: this, value, options }); return Promise.resolve('filled') }
  }
  const locator = new Locator()
  const signal = new AbortController().signal
  installEmptyBrowserFill(Locator)
  const patched = Locator.prototype.fill
  installEmptyBrowserFill(Locator)
  assert.equal(Locator.prototype.fill, patched)
  const options = { signal, typingThreshold: 100 }
  assert.equal(await locator.fill('', options), 'filled')
  assert.equal(calls[0].receiver, locator)
  assert.equal(calls[0].options.signal, signal)
  assert.equal(calls[0].options.typingThreshold, 0)
  assert.equal(options.typingThreshold, 100)
  for (const value of ['hello', 'multiline\ntext', false, true]) {
    await locator.fill(value, options)
    assert.equal(calls.at(-1).options, options)
  }
})

test('empty fill does not swallow failure or retry an action', async () => {
  let attempts = 0
  const failure = new Error('target closed')
  class Locator { async fill() { attempts++; throw failure } }
  installEmptyBrowserFill(Locator)
  await assert.rejects(new Locator().fill(''), error => error === failure)
  assert.equal(attempts, 1)
})
