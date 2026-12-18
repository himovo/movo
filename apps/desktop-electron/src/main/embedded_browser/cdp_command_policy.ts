const DEFAULT_CDP_TIMEOUT_MS = 25_000

export const OPTIONAL_NOOP_METHODS = new Set([
  'Target.setAutoAttach',
  'Runtime.runIfWaitingForDebugger',
])

export function shouldActivateOnCommand(method: string): boolean {
  return (
    method === 'Page.bringToFront'
    || method === 'Page.captureScreenshot'
    || method === 'DOM.getContentQuads'
    || method === 'DOM.getBoxModel'
    || method === 'DOM.scrollIntoViewIfNeeded'
    || method.startsWith('Input.')
  )
}

export function isMethodNotFound(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /wasn't found|not found|-32601/i.test(message)
}

export async function withCdpCommandTimeout<T>(
  method: string,
  promise: Promise<T>,
  signal: AbortSignal,
  timeoutMs = DEFAULT_CDP_TIMEOUT_MS,
): Promise<T> {
  let timer: NodeJS.Timeout | null = null
  let abort: () => void = () => undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        abort = () => reject(signal.reason)
        signal.addEventListener('abort', abort, { once: true })
        if (signal.aborted) abort()
      }),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error(`CDP command timed out (${method})`)),
          timeoutMs,
        )
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
    signal.removeEventListener('abort', abort)
  }
}
