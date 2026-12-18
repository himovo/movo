export class SessionKeyAliasMap {
  private readonly aliases = new Map<string, string>()

  alias(aliasId: string, canonicalSessionId: string): string {
    const cleanAlias = normalizeSessionKey(aliasId)
    const cleanCanonical = normalizeSessionKey(canonicalSessionId)
    if (cleanAlias && cleanCanonical && cleanAlias !== cleanCanonical) {
      this.aliases.set(cleanAlias, cleanCanonical)
    }
    return cleanCanonical
  }

  resolve(sessionId: string | undefined, fallback: string): string {
    const raw = normalizeSessionKey(sessionId ?? fallback)
    return this.aliases.get(raw) ?? raw
  }

  keysFor(sessionId: string): string[] {
    return [...this.aliases].filter(([, canonical]) => canonical === sessionId).map(([alias]) => alias)
  }

  clear(): void {
    this.aliases.clear()
  }
}

export function normalizeSessionKey(sessionId: string): string {
  const trimmed = String(sessionId || '').trim()
  return trimmed || 'default'
}
