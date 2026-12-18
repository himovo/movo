let sequence = 0

// Trace metadata only: never record expressions, arguments, URLs or results.
export function traceBrowserCommand(target: string, method: string): (phase: string) => void {
  if (process.env.MOVO_BROWSER_CDP_TRACE !== '1') return () => undefined
  const id = ++sequence
  const started = Date.now()
  return (phase) => console.info('[embedded-cdp]', JSON.stringify({
    id, target, method, phase, elapsedMs: Date.now() - started,
  }))
}
