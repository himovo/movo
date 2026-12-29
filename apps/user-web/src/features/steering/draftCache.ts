import type { Draft } from './contract'

// Files stay in the renderer, never in localStorage or an account-wide draft.
const cache = new Map<string, { owner: string; draft: Draft; expires: number }>()

export function saveDraft(owner: string, run: string, draft: Draft) {
  cache.delete(run)
  cache.set(run, { owner, draft, expires: Date.now() + 30 * 60_000 })
  while (cache.size > 8) cache.delete(cache.keys().next().value!)
}

export function takeDraft(owner: string, run?: string) {
  let found: string | undefined
  for (const [id, value] of cache) {
    if (value.expires < Date.now()) cache.delete(id)
    else if (value.owner === owner && (!run || id === run)) found = id
  }
  if (!found) return
  const draft = cache.get(found)?.draft
  cache.delete(found)
  return draft
}
