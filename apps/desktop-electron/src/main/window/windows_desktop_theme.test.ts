import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import { installWindowsDesktopTheme } from './windows_desktop_theme'

class ContentsStub extends EventEmitter {
  inserted: Array<{ css: string; origin: string | undefined }> = []
  destroyed = false
  isDestroyed(): boolean { return this.destroyed }
  async insertCSS(css: string, options?: { cssOrigin?: 'user' | 'author' }): Promise<string> {
    this.inserted.push({ css, origin: options?.cssOrigin })
    return 'test-key'
  }
}

test('Windows theme is restored after every renderer navigation', () => {
  const contents = new ContentsStub()
  const dispose = installWindowsDesktopTheme(contents, 'html { color: red }', 'win32')
  contents.emit('did-finish-load')
  contents.emit('did-finish-load')
  assert.deepEqual(contents.inserted, [
    { css: 'html { color: red }', origin: 'user' },
    { css: 'html { color: red }', origin: 'user' },
  ])
  dispose()
  contents.emit('did-finish-load')
  assert.equal(contents.inserted.length, 2)
})

test('macOS never installs or injects the Windows theme', () => {
  const contents = new ContentsStub()
  installWindowsDesktopTheme(contents, 'html { color: red }', 'darwin')
  contents.emit('did-finish-load')
  assert.equal(contents.inserted.length, 0)
  assert.equal(contents.listenerCount('did-finish-load'), 0)
})
