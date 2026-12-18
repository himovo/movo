import assert from 'node:assert/strict'
import test from 'node:test'
import { AgentPointerOverlay, readAgentPointerEvent } from './agent_pointer'

test('pointer accepts real finite mouse coordinates and identifies press feedback', () => {
  assert.deepEqual(readAgentPointerEvent({ type: 'mousePressed', x: 12.5, y: 80 }), { x: 12.5, y: 80, pressed: true })
  for (const params of [{ type: 'keyDown', x: 1, y: 2 }, { type: 'mouseMoved', x: NaN, y: 2 }, { type: 'mouseMoved', x: '1', y: 2 }]) {
    assert.equal(readAgentPointerEvent(params), null)
  }
})

test('overlay coalesces movement, preserves clicks and survives navigation errors', async () => {
  const seen: Array<{ x: number; pressed: boolean }> = []
  let release!: () => void
  let first = true
  const overlay = new AgentPointerOverlay({
    isDestroyed: () => false,
    executeJavaScriptInIsolatedWorld: async (world: number, scripts: any[]) => {
      assert.equal(world, 1008)
      const code = scripts[0].code as string
      seen.push(JSON.parse(code.slice(code.lastIndexOf(')(') + 2, -1)))
      if (first) { first = false; await new Promise<void>(resolve => { release = resolve }); throw new Error('navigation') }
      return undefined
    },
  } as any)
  overlay.show({ type: 'mouseMoved', x: 1, y: 2 })
  overlay.show({ type: 'mouseMoved', x: 2, y: 2 })
  overlay.show({ type: 'mouseMoved', x: 3, y: 2 })
  overlay.show({ type: 'mousePressed', x: 4, y: 2 })
  overlay.show({ type: 'mouseReleased', x: 4, y: 2 })
  release()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(seen.map(event => [event.x, event.pressed]), [[1, false], [3, false], [4, true], [4, false]])
})
