import assert from 'node:assert/strict'
import test from 'node:test'
import { windowChromeOptions } from './window_chrome'

test('uses inset native traffic lights on macOS', () => {
  assert.deepEqual(windowChromeOptions('darwin'), {
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 16 },
  })
})

test('reserves a separate native-control row on Windows', () => {
  assert.deepEqual(windowChromeOptions('win32'), {
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: '#64748b', height: 40 },
  })
})

test('keeps the existing native overlay controls on Linux', () => {
  const expected = {
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#00000000',
      symbolColor: '#64748b',
      height: 48,
    },
  }
  assert.deepEqual(windowChromeOptions('linux'), expected)
})
