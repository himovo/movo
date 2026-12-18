export class RuntimeLogBuffer {
  private entries: string[] = []
  private bytes = 0

  constructor(private readonly maxBytes = 128 * 1024) {
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1024) throw new TypeError('maxBytes must be at least 1024')
  }

  append(source: 'stdout' | 'stderr', value: string, secrets: readonly string[] = []): void {
    let line = value.replace(/[\r\n]+$/g, '')
    for (const secret of secrets) {
      if (secret) line = line.split(secret).join('[REDACTED]')
    }
    if (!line) return
    let entry = `${new Date().toISOString()} ${source}: ${line}`
    const entryBytes = Buffer.byteLength(entry, 'utf8')
    if (entryBytes > this.maxBytes) {
      entry = `[truncated] ${Buffer.from(entry, 'utf8').subarray(entryBytes - this.maxBytes + 32).toString('utf8')}`
    }
    this.entries.push(entry)
    this.bytes += Buffer.byteLength(entry, 'utf8')
    while (this.bytes > this.maxBytes && this.entries.length > 1) {
      const removed = this.entries.shift()
      if (removed) this.bytes -= Buffer.byteLength(removed, 'utf8')
    }
  }

  snapshot(): readonly string[] {
    return [...this.entries]
  }
}
