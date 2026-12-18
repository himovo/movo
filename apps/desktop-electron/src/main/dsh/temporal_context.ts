export interface DshTemporalContext {
  captured_at_utc: string
  user_local_time: string
  user_timezone: string
}

function offsetAt(instant: Date, timezone: string): number {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(instant)
  const value = Object.fromEntries(parts.map(part => [part.type, part.value]))
  const represented = Date.UTC(
    Number(value.year), Number(value.month) - 1, Number(value.day),
    Number(value.hour), Number(value.minute), Number(value.second),
  )
  return Math.round((represented - Math.floor(instant.getTime() / 1000) * 1000) / 60_000)
}

function localIso(instant: Date, timezone: string, offsetMinutes: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(instant)
  const value = Object.fromEntries(parts.map(part => [part.type, part.value]))
  const sign = offsetMinutes < 0 ? '-' : '+'
  const absolute = Math.abs(offsetMinutes)
  const offset = `${sign}${String(Math.floor(absolute / 60)).padStart(2, '0')}:${String(absolute % 60).padStart(2, '0')}`
  return `${value.year}-${value.month}-${value.day}T${value.hour}:${value.minute}:${value.second}${offset}`
}

export function captureTemporalContext(timezone: string, now = new Date()): DshTemporalContext {
  const resolved = timezone.trim() || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  // Intl throws for invalid zones; fail before a turn rather than silently assigning a wrong time.
  const offset = offsetAt(now, resolved)
  return {
    captured_at_utc: now.toISOString(),
    user_local_time: localIso(now, resolved, offset),
    user_timezone: resolved,
  }
}
