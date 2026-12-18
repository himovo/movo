import test from 'node:test'
import assert from 'node:assert/strict'
import { checkBrowserTarget } from '../src/desktop-native/browser-artifact-guard.mjs'
import { apply } from '../src/desktop-native/embedded-browser-provider.mjs'

test('browser rejects internal artifact routes but allows public pages', () => {
  for (const name of ['navigate_page', 'new_page']) {
    for (const url of ['/askai-api/api/files/user-a/image.png', 'http://127.0.0.1:8000/api/files/user-a/image.png', '/api%2Ffiles/user-a/image.png']) {
      assert.throws(() => checkBrowserTarget(name, { url }), /object_path/)
    }
    checkBrowserTarget(name, { url: 'https://www.baidu.com/s?wd=AskBot' })
  }
})

test('reject artifact before browser dispatch or connection check', async () => {
  let execute
  apply({
    get: () => ({}),
    effect() {},
    on(name, handler) { if (name === 'tools/execute') execute = handler },
  }, {})
  let dispatched = false
  await assert.rejects(execute({
    name: 'mcp__chrome-devtools-mcp__navigate_page', arguments: { url: '/askai-api/api/files/user-a/image.png' },
  }, () => { dispatched = true }), /image tool/)
  assert.equal(dispatched, false)
})
