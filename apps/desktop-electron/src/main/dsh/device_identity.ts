import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

export class DeviceIdentityStore {
  private cached = ''

  constructor(private readonly filePath: string) {}

  async get(): Promise<string> {
    if (this.cached) return this.cached
    try {
      const current = (await readFile(this.filePath, 'utf8')).trim()
      if (/^[0-9a-f-]{36}$/i.test(current)) this.cached = current
    } catch {}
    if (!this.cached) {
      this.cached = randomUUID()
      await mkdir(dirname(this.filePath), { recursive: true, mode: 0o700 })
      await writeFile(this.filePath, this.cached, { encoding: 'utf8', mode: 0o600 })
    }
    return this.cached
  }
}
