interface ToolGatewayProfile {
  gatewayUrl?: string
  [key: string]: unknown
}

interface ModelGatewayProfile {
  gatewayUrl?: string
  bundleGatewayUrl?: string
  pluginGatewayUrl?: string
  toolProfile?: ToolGatewayProfile
  [key: string]: unknown
}

function gatewayUrl(backendUrl: string, path: string): string {
  const backend = new URL(backendUrl)
  if (!['http:', 'https:'].includes(backend.protocol)) {
    throw new Error('MOVO backend URL must use HTTP or HTTPS')
  }
  if (backend.username || backend.password) {
    throw new Error('MOVO backend URL cannot contain credentials')
  }
  backend.search = ''
  backend.hash = ''
  backend.pathname = `${backend.pathname.replace(/\/+$/, '')}${path}`
  return backend.toString()
}

/**
 * Desktop DSH runs on the employee machine, outside the customer's Docker
 * network. Bind its short-lived credentials to the configured public MOVO
 * backend instead of leaking Compose-only service names such as `chat-api`.
 */
export function bindDesktopGatewayUrls<T extends ModelGatewayProfile>(profile: T, backendUrl: string): T {
  const toolProfile = profile.toolProfile
    ? { ...profile.toolProfile, gatewayUrl: gatewayUrl(backendUrl, '/internal/dsh/tools') }
    : undefined
  return {
    ...profile,
    gatewayUrl: gatewayUrl(backendUrl, '/internal/dsh/model/generate'),
    ...(profile.bundleGatewayUrl ? { bundleGatewayUrl: gatewayUrl(backendUrl, '/internal/dsh/skill-bundles') } : {}),
    ...(profile.pluginGatewayUrl ? { pluginGatewayUrl: gatewayUrl(backendUrl, '/internal/dsh/plugin-archives') } : {}),
    ...(toolProfile ? { toolProfile } : {}),
  }
}
