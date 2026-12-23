export function webUrl(raw: string): URL {
  const url = new URL(raw)
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Invalid SSO URL')
  }
  return url
}

export function ssoCallback(authorizeUrl: string, state: string) {
  const params = webUrl(authorizeUrl).searchParams
  if (!state || params.get('state') !== state) throw new Error('Invalid SSO state')
  const target = webUrl(params.get('redirect_uri') || params.get('service') || '')
  return (raw: string): string | undefined => {
    const url = new URL(raw)
    if (url.origin !== target.origin || url.pathname !== target.pathname) return
    const query = url.searchParams
    if (query.has('error') || query.getAll('state').length !== 1 || query.get('state') !== state) return ''
    return query.get('code') || query.get('authCode') || query.get('ticket') || ''
  }
}
