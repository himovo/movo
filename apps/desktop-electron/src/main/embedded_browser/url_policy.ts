const ALLOWED_WEB_PROTOCOLS = new Set(['http:', 'https:', 'about:'])

export function isAllowedEmbeddedUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw)
    return ALLOWED_WEB_PROTOCOLS.has(parsed.protocol)
  } catch {
    return false
  }
}

export function normalizeEmbeddedNavigationUrl(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return 'about:blank'
  if (/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(trimmed)) {
    return `http://${trimmed}`
  }
  if (/^[a-zA-Z\d.-]+:\d+(?:\/|$)/.test(trimmed)) {
    return `https://${trimmed}`
  }
  if (/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(trimmed)) {
    return trimmed
  }
  return `https://${trimmed}`
}

export function isExternalHttpUrl(raw: string): boolean {
  return /^https?:\/\//i.test(raw.trim())
}
