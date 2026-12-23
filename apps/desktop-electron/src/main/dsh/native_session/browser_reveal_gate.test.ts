import assert from 'node:assert/strict'
import test from 'node:test'
import { BrowserRevealGate } from './browser_reveal_gate'
import { canRevealPage } from '../../embedded_browser/url_policy'

const tool = (op: string) => 'mcp__chrome-devtools-mcp__' + op
const navigation = { name: tool('navigate_page') }

test('only successful page operations can reveal, once per live turn', () => {
  const gate = new BrowserRevealGate()
  const attempts: string[] = []
  let ready = false
  function send(id: string, cursor: number, nativeType: string, data: Record<string, unknown>) {
    gate.accept(id, { cursor, nativeType, data, time: 0 }, () => { attempts.push(id); return ready })
  }
  gate.begin('a', 10)
  send('a', 10, 'tool/ptc-dispatch', navigation)
  send('a', 11, 'tool/ptc-dispatch', { name: tool('list_pages') })
  send('a', 12, 'tool/code-dispatch-start', navigation)
  send('a', 13, 'tool/code-dispatch', { ...navigation, isError: true })
  send('a', 14, 'tool/ptc-dispatch', { name: tool('take_snapshot') })
  send('a', 15, 'tool/call', { ...navigation, callId: '1' })
  send('a', 16, 'tool/result', { message: { source: { callId: '1' }, isError: true } })
  assert.deepEqual(attempts, [])
  send('a', 17, 'tool/ptc-dispatch', { name: tool('new_page') })
  ready = true
  send('a', 17, 'tool/ptc-dispatch', { name: tool('new_page') })
  send('a', 18, 'tool/ptc-dispatch', navigation)
  send('a', 19, 'tool/code-dispatch', navigation)
  assert.deepEqual(attempts, ['a', 'a'])
  gate.begin('b', 0)
  send('b', 1, 'tool/call', { ...navigation, callId: '2' })
  send('b', 2, 'tool/result', { message: { source: { callId: '2' } } })
  gate.begin('a', 19)
  send('a', 20, 'turn/end', {})
  send('a', 21, 'tool/ptc-dispatch', navigation)
  assert.deepEqual(attempts, ['a', 'a', 'b'])
})

test('blank, local validation and non-web pages remain in the background', () => {
  for (const url of ['', 'about:blank', 'file:///demo.html', 'http://localhost:3011', 'http://127.0.0.1', 'http://[::1]', 'data:text/html,test']) {
    assert.equal(canRevealPage(url), false, url)
  }
  assert.equal(canRevealPage('https://example.org/'), true)
})
