import assert from 'node:assert/strict'
import test from 'node:test'
import { rendererBoundsToWindowDip } from './browser_bounds'

test('keeps renderer bounds unchanged at the default zoom level', () => {
  assert.deepEqual(
    rendererBoundsToWindowDip(
      { x: 640, y: 96, width: 800, height: 804 },
      1,
      [1440, 900],
    ),
    { x: 640, y: 96, width: 800, height: 804 },
  )
})

test('converts zoomed renderer CSS coordinates to window DIP coordinates', () => {
  assert.deepEqual(
    rendererBoundsToWindowDip(
      { x: 582, y: 87, width: 727, height: 731 },
      1.1,
      [1440, 900],
    ),
    { x: 640, y: 96, width: 800, height: 804 },
  )
})

test('clips converted bounds to the remaining content area', () => {
  assert.deepEqual(
    rendererBoundsToWindowDip(
      { x: 900, y: 100, width: 700, height: 900 },
      1.25,
      [1440, 900],
    ),
    { x: 1125, y: 125, width: 315, height: 775 },
  )
})

test('falls back to unit scale for an invalid zoom factor', () => {
  assert.deepEqual(
    rendererBoundsToWindowDip(
      { x: 400, y: 60, width: 600, height: 500 },
      Number.NaN,
      [1200, 800],
    ),
    { x: 400, y: 60, width: 600, height: 500 },
  )
})
