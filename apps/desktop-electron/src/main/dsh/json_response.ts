// Error pages from proxies and application servers are not necessarily JSON.
// Never include raw bodies: they can contain infrastructure or credential data.
export async function readJsonResponse<T = any>(response: Response, operation: string): Promise<T> {
  const text = await response.text()
  try {
    return JSON.parse(text) as T
  } catch {
    const status = response.status
    throw new Error(`${operation} (${status}): ${response.ok ? 'invalid JSON response' : 'server returned a non-JSON error response'}`)
  }
}
