import assert from 'node:assert/strict'
import test from 'node:test'
import { CuaPointerTracker, type DesktopPointerMove } from './cua_pointer_tracker'

test('CuaPointerTracker maps screenshot pixel coordinates, relative coordinates, and AX actions onto screen space', () => {
  const moves: DesktopPointerMove[] = []
  let hidden = 0
  const tracker = new CuaPointerTracker(
    (move) => moves.push(move),
    () => { hidden += 1 },
  )

  tracker.accept('sess-1', {
    cursor: 1,
    nativeType: 'tool/ptc-dispatch',
    data: {
      name: 'cua',
      arguments: { method: 'screenshot', params: { appHandle: 'app:1', windowId: 100 } },
      content: [{
        type: 'text',
        text: JSON.stringify({
          windowId: 100,
          bounds: { x: 200, y: 100, width: 600, height: 400 },
          pixelWidth: 1200,
          pixelHeight: 800,
        }),
      }],
    },
  } as any)

  // Absolute screenshot-pixel click (2x Retina -> DIP)
  tracker.accept('sess-1', {
    cursor: 2,
    nativeType: 'tool/ptc-dispatch-start',
    data: {
      name: 'cua',
      arguments: { method: 'click', params: { appHandle: 'app:1', windowId: 100, x: 600, y: 400 } },
    },
  } as any)

  // Duplicate cursor must be ignored
  tracker.accept('sess-1', {
    cursor: 2,
    nativeType: 'tool/ptc-dispatch-start',
    data: {
      name: 'cua',
      arguments: { method: 'click', params: { appHandle: 'app:1', windowId: 100, x: 600, y: 400 } },
    },
  } as any)

  // Relative coordinate move
  tracker.accept('sess-1', {
    cursor: 3,
    nativeType: 'tool/ptc-dispatch-start',
    data: {
      name: 'cua',
      arguments: { method: 'mouseMove', params: { appHandle: 'app:1', windowId: 100, x: 0.25, y: 0.5, relative: true } },
    },
  } as any)

  // AX action without explicit coordinates resolves to tracked window anchor
  tracker.accept('sess-1', {
    cursor: 4,
    nativeType: 'tool/ptc-dispatch-start',
    data: {
      name: 'cua',
      arguments: { method: 'performAction', params: { appHandle: 'app:1', elementId: '72', action: 'AXPress' } },
    },
  } as any)

  tracker.accept('sess-1', { cursor: 5, nativeType: 'turn/end', data: {} } as any)

  assert.deepEqual(moves, [
    { x: 500, y: 300, pressed: true },
    { x: 350, y: 300, pressed: false },
    { x: 500, y: 348, pressed: true },
  ])
  assert.equal(hidden, 1)
})

test('CuaPointerTracker ignores pointer moves and hides during historical replay while still caching window bounds', () => {
  const moves: DesktopPointerMove[] = []
  let hidden = 0
  const tracker = new CuaPointerTracker(
    (move) => moves.push(move),
    () => { hidden += 1 },
  )

  // Replayed historical events (isLive = false) must never flash the overlay
  tracker.accept('sess-history', {
    cursor: 1,
    nativeType: 'tool/ptc-dispatch',
    data: {
      name: 'cua',
      arguments: { method: 'listWindows', params: { appHandle: 'app:9' } },
      content: [{
        type: 'text',
        text: JSON.stringify([{ windowId: 900, bounds: { x: 100, y: 50, width: 400, height: 300 } }]),
      }],
    },
  } as any, false)
  tracker.accept('sess-history', {
    cursor: 2,
    nativeType: 'tool/ptc-dispatch-start',
    data: {
      name: 'cua',
      arguments: { method: 'click', params: { appHandle: 'app:9', windowId: 900, x: 50, y: 50 } },
    },
  } as any, false)
  tracker.accept('sess-history', { cursor: 3, nativeType: 'turn/end', data: {} } as any, false)

  assert.equal(moves.length, 0)
  assert.equal(hidden, 0)

  // A subsequent live turn reuses the cached window bounds and moves the pointer
  tracker.accept('sess-history', {
    cursor: 4,
    nativeType: 'tool/ptc-dispatch-start',
    data: {
      name: 'cua',
      arguments: { method: 'performAction', params: { appHandle: 'app:9', elementId: '1', action: 'AXPress' } },
    },
  } as any, true)
  assert.deepEqual(moves, [{ x: 300, y: 236, pressed: true }])
})
