export type Scope = readonly [string | undefined, string | undefined, string | null, string]
const pending = new Map<string, Promise<void>>()
const storageKey = (scope: Scope) => 'movo.reasoning.' + JSON.stringify(scope)
function token(scope: Scope) {
  if (!scope[1] || !scope[3] || typeof window === 'undefined') return ''
  try { return localStorage.getItem('auth_token') || '' } catch { return '' }
}

export function cached(scope: Scope) {
  try { return localStorage.getItem(storageKey(scope)) || '' } catch { return '' }
}
function cache(scope: Scope, level: string) {
  try {
    if (level) localStorage.setItem(storageKey(scope), level)
    else localStorage.removeItem(storageKey(scope))
  } catch { /* Storage may be disabled. */ }
}

export function remember(scope: Scope, level: string, initialize = false) {
  cache(scope, level)
  const auth = token(scope)
  if (!auth) return
  const key = storageKey(scope)
  const task = (pending.get(key) || Promise.resolve()).then(async () => {
    const api = await import('../../api/models')
    if (auth === token(scope)) await api.saveReasoningPreference(scope[3], scope[2] || '', level, initialize)
  }).catch(() => { /* Keep the local choice when offline. */ })
  pending.set(key, task)
  void task.finally(() => { if (pending.get(key) === task) pending.delete(key) })
}

export async function restore(scope: Scope, current: () => boolean) {
  const auth = token(scope)
  if (!auth) return
  try {
    const api = await import('../../api/models')
    await pending.get(storageKey(scope))
    if (!current() || auth !== token(scope)) return
    const value = await api.getReasoningPreference(scope[3], scope[2] || '')
    if (!current() || auth !== token(scope)) return
    if (value == null) {
      const legacy = cached(scope)
      if (legacy) remember(scope, legacy, true)
      return
    }
    cache(scope, value)
    return value
  } catch { return }
}
