import { readJsonResponse } from './json_response'
import type { DshRuntimeConnection } from './runtime_contracts'

interface RequestOptions { method?: string; body?: unknown; timeoutMs?: number }

export const RUNTIME_CREATION_TIMEOUT_MS = 180_000

export class DshRuntimeApiClient {
  constructor(
    private readonly connection: () => DshRuntimeConnection | null,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  async request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const connection = this.connection()
    if (!connection) throw new Error('local DSH Runtime is not ready')
    let response: Response
    const timeoutMs = options.timeoutMs ?? 30_000
    try {
      response = await this.fetcher(`${connection.baseUrl}${path}`, {
        method: options.method ?? 'GET',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          authorization: `Bearer ${connection.authToken}`,
          ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      })
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') {
        throw new Error(`Local DSH request timed out after ${timeoutMs / 1000} seconds: ${path}`)
      }
      throw error
    }
    const payload = await readJsonResponse(response, `Local DSH request ${options.method ?? 'GET'} ${path.split('?')[0]}`)
    if (!response.ok) throw new Error(payload?.error?.message || `DSH Runtime request failed (${response.status})`)
    return payload as T
  }

  async streamNdjson(path: string, listener: (value: any) => void, signal: AbortSignal, idleMs = 30_000): Promise<void> {
    const connection = this.connection()
    if (!connection) throw new Error('local DSH Runtime is not ready')
    // Heartbeats arrive even during long tools. A stalled transport only
    // triggers cursor replay, never a task timeout.
    const idle = new AbortController()
    const timer = setTimeout(() => idle.abort(), idleMs).unref()
    try {
      const response = await this.fetcher(`${connection.baseUrl}${path}`, {
        headers: { authorization: `Bearer ${connection.authToken}` }, signal: AbortSignal.any([signal, idle.signal]),
      })
      if (!response.ok || !response.body) throw new Error(`DSH Runtime event stream failed (${response.status})`)
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      while (true) {
        const { done, value } = await reader.read()
        timer.refresh()
        buffer += decoder.decode(value, { stream: !done })
        while (buffer.includes('\n')) {
          const index = buffer.indexOf('\n')
          const line = buffer.slice(0, index).trim()
          buffer = buffer.slice(index + 1)
          if (line) listener(JSON.parse(line))
        }
        if (done) break
      }
      if (buffer.trim()) listener(JSON.parse(buffer))
    } finally {
      clearTimeout(timer)
      idle.abort()
    }
  }
}
