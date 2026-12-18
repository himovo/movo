interface ValidationIssue {
  loc?: unknown
  msg?: unknown
  message?: unknown
}

function validationIssueMessage(issue: ValidationIssue): string {
  const location = Array.isArray(issue.loc)
    ? issue.loc.filter(part => part !== 'body').map(String).join('.')
    : ''
  const message = typeof issue.msg === 'string'
    ? issue.msg
    : typeof issue.message === 'string'
      ? issue.message
      : ''
  return [location, message].filter(Boolean).join(': ')
}

export function apiErrorMessage(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== 'object') return fallback
  const value = payload as Record<string, unknown>
  if (Array.isArray(value.detail)) {
    const messages = value.detail.map(item =>
      item && typeof item === 'object' ? validationIssueMessage(item as ValidationIssue) : String(item),
    ).filter(Boolean)
    if (messages.length) return messages.join('; ')
  }
  if (typeof value.detail === 'string' && value.detail.trim()) return value.detail
  if (value.detail && typeof value.detail === 'object') {
    const detail = value.detail as Record<string, unknown>
    if (typeof detail.message === 'string' && detail.message.trim()) return detail.message
  }
  if (typeof value.message === 'string' && value.message.trim()) return value.message
  return fallback
}
