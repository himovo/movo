import assert from 'node:assert/strict'
import test from 'node:test'

import { configureElectronNodeChildren } from './electron-node-children.mjs'

test('Windows Electron descendants execute JavaScript as Node', () => {
  const env = {}
  assert.equal(configureElectronNodeChildren({
    platform: 'win32', versions: { electron: '37.10.3' }, env,
  }), true)
  assert.equal(env.ELECTRON_RUN_AS_NODE, '1')
})

test('plain Windows Node remains unchanged', () => {
  const env = {}
  assert.equal(configureElectronNodeChildren({
    platform: 'win32', versions: { node: '22.19.0' }, env,
  }), false)
  assert.equal(env.ELECTRON_RUN_AS_NODE, undefined)
})

test('macOS Electron remains unchanged', () => {
  const env = {}
  assert.equal(configureElectronNodeChildren({
    platform: 'darwin', versions: { electron: '37.10.3' }, env,
  }), false)
  assert.equal(env.ELECTRON_RUN_AS_NODE, undefined)
})
