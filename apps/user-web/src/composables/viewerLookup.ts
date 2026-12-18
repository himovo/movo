/** One bounded, in-memory entry per lookup. Never use for authorization or conversation state. */
export function viewerLookup<T>(fetchValue: (tenant: string) => Promise<T>, ttlMs = 30_000) {
  let entry: { viewer: string; tenant: string; token: string; until: number; result: Promise<T> } | undefined
  return (viewer: string, tenant: string, token: string, force = false) => {
    if (!viewer || !token) {
      entry = undefined
      return fetchValue(tenant)
    }
    if (!force && entry && entry.viewer === viewer && entry.tenant === tenant &&
        entry.token === token && Date.now() < entry.until) return entry.result
    const result = fetchValue(tenant)
    entry = { viewer, tenant, token, result, until: Infinity }
    result.then(() => {
      if (entry?.result === result) entry.until = Date.now() + ttlMs
    }, () => {
      if (entry?.result === result) entry = undefined
    })
    return result
  }
}
