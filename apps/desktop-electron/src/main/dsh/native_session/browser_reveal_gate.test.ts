import assert from 'node:assert/strict'
import test from 'node:test'
import { BrowserRevealGate } from './browser_reveal_gate'

test('browser reveal is once per turn, isolated by session, and excludes replay', () => {
  const gate = new BrowserRevealGate()
  const name = 'mcp__chrome-devtools-mcp__take_snapshot'
  assert.equal(gate.consume('a', 10, 'tool/call', name), false)
  gate.begin('a', 10)
  assert.equal(gate.consume('a', 10, 'tool/call', name), false)
  assert.equal(gate.consume('a', 11, 'tool/call', 'run_code'), false)
  assert.equal(gate.consume('a', 12, 'tool/ptc-dispatch-start', name), true)
  assert.equal(gate.consume('a', 12, 'tool/ptc-dispatch-start', name), false)
  assert.equal(gate.consume('a', 13, 'tool/call', name), false)
  gate.begin('b', 0)
  assert.equal(gate.consume('b', 1, 'tool/code-dispatch-start', name), true)
  gate.begin('a', 13)
  assert.equal(gate.consume('a', 14, 'tool/call', name), true)
  gate.end('a')
  assert.equal(gate.consume('a', 15, 'tool/call', name), false)
  gate.clear()
  assert.equal(gate.consume('b', 2, 'tool/call', name), false)
})
