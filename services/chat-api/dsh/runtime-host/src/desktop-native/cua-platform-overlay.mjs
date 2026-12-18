import { isAbsolute } from 'node:path'
import { resolveRuntimeModuleUrl, tryResolveRuntimeModulePath } from './module-resolver.mjs'
import { pathToFileURL } from 'node:url'

export function normalizeDesktopNativeOptions(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return Object.freeze({
      enabled: false,
      browserCdpBaseUrl: '',
      browserCdpToken: '',
      enableCua: false,
      cuaHelperPath: '',
    })
  }
  const browserCdpBaseUrl = typeof raw.browserCdpBaseUrl === 'string'
    ? raw.browserCdpBaseUrl.trim()
    : ''
  const browserCdpToken = typeof raw.browserCdpToken === 'string'
    ? raw.browserCdpToken.trim()
    : ''
  const cuaHelperPath = typeof raw.cuaHelperPath === 'string'
    ? raw.cuaHelperPath.trim()
    : ''
  if (cuaHelperPath && !isAbsolute(cuaHelperPath)) {
    throw new Error('desktopNative.cuaHelperPath must be an absolute path')
  }
  return Object.freeze({
    enabled: Boolean(raw.enabled ?? (browserCdpBaseUrl || raw.enableCua)),
    browserCdpBaseUrl,
    browserCdpToken,
    enableCua: Boolean(raw.enableCua),
    cuaHelperPath,
  })
}

export function buildDesktopNativeHostRows(desktopNative) {
  const options = normalizeDesktopNativeOptions(desktopNative)
  if (!options.enabled) return []

  const rows = [
    {
      id: 'browser-use',
      name: resolveRuntimeModuleUrl('@deepseek-ai/dsh-browser-use'),
    },
  ]

  if (options.browserCdpBaseUrl && options.browserCdpToken) {
    rows.push({
      id: 'embedded-browser-mcp',
      name: new URL('./embedded-browser-provider.mjs', import.meta.url).href,
      config: {
        endpointBaseUrl: options.browserCdpBaseUrl,
        token: options.browserCdpToken,
      },
    })
  }

  if (options.enableCua) {
    rows.push({
      id: 'cua-provider-registry',
      name: resolveRuntimeModuleUrl('@deepseek-ai/dsh-computer-use'),
    })

    if (process.platform === 'darwin') {
      const macProviderPath = tryResolveRuntimeModulePath('@deepseek-ai/dsh-cua-macos')
      if (macProviderPath) {
        rows.push(
          {
            id: 'cua',
            name: pathToFileURL(macProviderPath).href,
            config: {
              agentPreset: false,
              ...(options.cuaHelperPath ? { helperPath: options.cuaHelperPath } : {}),
            },
          },
          {
            id: 'ui-cua',
            name: resolveRuntimeModuleUrl('@deepseek-ai/dsh-cua'),
            config: { enabled: true },
          },
        )
      }
    } else if (process.platform === 'win32') {
      const winProviderPath = tryResolveRuntimeModulePath(
        '@deepseek-ai/dsh-cua-windows',
      )
      if (winProviderPath) {
        rows.push({
          id: 'cua-win32',
          name: pathToFileURL(winProviderPath).href,
          config: { agentPreset: false },
        })
      }
    }
  }

  return rows
}
