export function isServerRunUnattached(params: {
  sessionId: string | null | undefined
  serverRunningSessionIds: ReadonlySet<string>
  running: boolean
  hasForeignRun: boolean
  hasAttachedDesktopSession: boolean
}): boolean {
  if (
    !params.sessionId
    || params.running
    || params.hasForeignRun
    || params.hasAttachedDesktopSession
  ) {
    return false
  }
  return params.serverRunningSessionIds.has(params.sessionId)
}
