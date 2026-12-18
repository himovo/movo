import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import { installBrowserDialogLifecycle } from '../src/desktop-native/browser-dialog-lifecycle.mjs'

test('native dialog closure invalidates stale handles and subsequent dialogs still work', async () => {
  class Page {
    client = new EventEmitter()
    dialog = { marker: 'current' }
    pptrPage = { _client: () => this.client }
    async init() {}
    getDialog() { return this.dialog }
    dispose() {}
  }
  installBrowserDialogLifecycle(Page)
  const page = new Page()
  await page.init()
  await page.init()
  assert.equal(page.client.listenerCount('Page.javascriptDialogClosed'), 1)
  page.client.emit('Page.javascriptDialogOpening')
  assert.equal(page.getDialog(), page.dialog)
  page.client.emit('Page.javascriptDialogClosed')
  assert.equal(page.getDialog(), undefined)
  page.client.emit('Page.javascriptDialogOpening')
  assert.equal(page.getDialog(), page.dialog)
  page.dispose()
  assert.equal(page.client.listenerCount('Page.javascriptDialogClosed'), 0)
})
