const MAX_ARGUMENT_BYTES = 1_000_000

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

/**
 * DSH transports native tool arguments as JSON text. Normalize that wire
 * representation once at the desktop boundary so every downstream consumer
 * receives the stable V3 object contract.
 */
export function projectToolArguments(value: unknown): Record<string, unknown> | undefined {
  if (isRecord(value)) return value
  if (typeof value !== 'string') return undefined
  const source = value.trim()
  if (!source || Buffer.byteLength(source, 'utf8') > MAX_ARGUMENT_BYTES) return undefined
  try {
    const parsed: unknown = JSON.parse(source)
    return isRecord(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}
