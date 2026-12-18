import type { BrowserWindowConstructorOptions } from 'electron'

type WindowChromeOptions = Pick<
  BrowserWindowConstructorOptions,
  'titleBarStyle' | 'titleBarOverlay' | 'trafficLightPosition'
>

/**
 * Keep native window controls while letting the renderer own the otherwise
 * wasted title-bar strip. macOS uses inset traffic lights; Windows reserves
 * a dedicated native-control row, while Linux keeps the existing overlay.
 */
export function windowChromeOptions(platform: NodeJS.Platform = process.platform): WindowChromeOptions {
  if (platform === 'darwin') {
    return {
      titleBarStyle: 'hiddenInset',
      trafficLightPosition: { x: 16, y: 16 },
    }
  }
  if (platform === 'win32') {
    return {
      titleBarStyle: 'hidden',
      titleBarOverlay: { color: '#00000000', symbolColor: '#64748b', height: 40 },
    }
  }
  return {
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#00000000',
      symbolColor: '#64748b',
      height: 48,
    },
  }
}
