import type { NativeBrowserSessionState } from '../../platform/nativeAutomationTypes'

export function mergeBrowserSessionState(
  cache: Record<string, NativeBrowserSessionState>,
  incoming: NativeBrowserSessionState,
): Record<string, NativeBrowserSessionState> {
  const keys = new Set([incoming.sessionId, ...(incoming.sessionAliases || [])])
  for (const [key, state] of Object.entries(cache)) {
    if (state.sessionId === incoming.sessionId) keys.add(key)
  }
  return { ...cache, ...Object.fromEntries([...keys].map(key => [key, incoming])) }
}
