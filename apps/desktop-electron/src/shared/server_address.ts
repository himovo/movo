export interface EnterpriseEndpoints {
  service_url: string
  backend_url: string
  agent_ws_url: string
  setup_status_url: string
}

/** The browser agent uses the same public backend route as ordinary API calls. */
export function agentWebSocketUrl(backendUrl: string): string {
  const raw = backendUrl.trim().replace(/\/+$/, '')
  if (!raw) return ''
  const url = new URL(raw)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('The backend address must use HTTP or HTTPS')
  }
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${url.toString().replace(/\/+$/, '')}/api/agent/connect`
}

/** Convert the single customer-facing deployment address into internal endpoints. */
export function enterpriseEndpoints(input: string): EnterpriseEndpoints {
  let raw = input.trim()
  if (!raw) throw new Error('Enter your enterprise MOVO service address')
  if (!/^[a-z][a-z\d+.-]*:\/\//i.test(raw)) {
    raw = /^(localhost|127\.0\.0\.1|\[::1\])(?=[:/]|$)/i.test(raw)
      ? `http://${raw}`
      : `https://${raw}`
  }

  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error('Enter a valid HTTP or HTTPS address')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('The service address must use HTTP or HTTPS')
  }
  if (url.username || url.password) throw new Error('The service address cannot contain credentials')
  if (url.search || url.hash) throw new Error('The service address cannot contain query parameters or a fragment')

  let path = url.pathname.replace(/\/+$/, '')
  path = path.replace(/\/(?:admin\/setup|admin|askai-api)$/i, '')
  const serviceUrl = `${url.origin}${path}`
  const backendUrl = `${serviceUrl}/askai-api`

  return {
    service_url: serviceUrl,
    backend_url: backendUrl,
    agent_ws_url: agentWebSocketUrl(backendUrl),
    setup_status_url: `${serviceUrl}/admin-api/api/setup/status`,
  }
}
