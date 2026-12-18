import assert from 'node:assert/strict'
import test from 'node:test'
import { withPlatformEditingCommand } from './electron_input_bridge'
import {
  isAllowedEmbeddedUrl,
  isExternalHttpUrl,
  normalizeEmbeddedNavigationUrl,
} from './url_policy'

test('url policy normalizes bare domains and restricts embedded schemes', () => {
  assert.equal(normalizeEmbeddedNavigationUrl('xiaohongshu.com/explore'), 'https://xiaohongshu.com/explore')
  assert.equal(normalizeEmbeddedNavigationUrl('localhost:3000/app'), 'http://localhost:3000/app')
  assert.equal(normalizeEmbeddedNavigationUrl('127.0.0.1:8080'), 'http://127.0.0.1:8080')
  assert.equal(normalizeEmbeddedNavigationUrl(''), 'about:blank')

  assert.equal(isAllowedEmbeddedUrl('https://www.xiaohongshu.com'), true)
  assert.equal(isAllowedEmbeddedUrl('http://127.0.0.1:3000'), true)
  assert.equal(isAllowedEmbeddedUrl('about:blank'), true)
  assert.equal(isAllowedEmbeddedUrl('file:///etc/passwd'), false)
  assert.equal(isAllowedEmbeddedUrl('javascript:alert(1)'), false)
  assert.equal(isExternalHttpUrl('https://example.com'), true)
  assert.equal(isExternalHttpUrl('mailto:user@example.com'), false)
})

test('macOS Command+A carries its editing command only on key down', () => {
  const params = { type: 'rawKeyDown', code: 'KeyA', key: 'a', modifiers: 4 }
  assert.deepEqual(
    withPlatformEditingCommand('Input.dispatchKeyEvent', params, 'darwin'),
    { ...params, commands: ['selectAll'] },
  )
  for (const changed of [
    { type: 'keyUp' },
    { modifiers: 12 },
    { modifiers: 2 },
    { code: 'KeyQ', key: 'q' },
    { commands: ['copy'] },
  ]) {
    const input = { ...params, ...changed }
    assert.equal(withPlatformEditingCommand('Input.dispatchKeyEvent', input, 'darwin'), input)
  }
  assert.equal(withPlatformEditingCommand('Input.dispatchKeyEvent', params, 'win32'), params)
  assert.equal(withPlatformEditingCommand('Other', params, 'darwin'), params)
  assert.equal('commands' in params, false)
})

test('macOS clipboard shortcuts preserve explicit commands and map keydown only', () => {
  for (const [key, command] of [['c', 'copy'], ['x', 'cut'], ['v', 'paste']] as const) {
    const input = { type: 'rawKeyDown', key, modifiers: 4 }
    assert.deepEqual(
      withPlatformEditingCommand('Input.dispatchKeyEvent', input, 'darwin'),
      { ...input, commands: [command] },
    )
  }
})

test('macOS undo and redo use native edit commands without overriding callers', () => {
  for (const [modifiers, command] of [[4, 'undo'], [12, 'redo']] as const) {
    const input = { type: 'rawKeyDown', key: 'z', modifiers }
    assert.deepEqual(
      withPlatformEditingCommand('Input.dispatchKeyEvent', input, 'darwin'),
      { ...input, commands: [command] },
    )
    for (const changed of [{ type: 'keyUp' }, { commands: ['customCommand'] }]) {
      const preserved = { ...input, ...changed }
      assert.equal(withPlatformEditingCommand('Input.dispatchKeyEvent', preserved, 'darwin'), preserved)
    }
    assert.equal(withPlatformEditingCommand('Input.dispatchKeyEvent', input, 'win32'), input)
  }
})
