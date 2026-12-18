import { app } from 'electron'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Settings } from '../../shared/contracts'
import { agentWebSocketUrl } from '../../shared/server_address'

const defaults: Settings = {
  service_url: '',
  server_configured: false,
  backend_url: '',
  agent_ws_url: '',
  user_id: '',
  auth_token: '',
  auto_start_agent: true,
  language: 'zh',
  timezone: '',
}

export class SettingsStore {
  private cached: Settings | null = null

  get(): Settings {
    if (!this.cached) throw new Error('Settings store has not been loaded')
    return { ...this.cached }
  }

  async load(): Promise<Settings> {
    try {
      const parsed = JSON.parse(await readFile(this.path(), 'utf8')) as Partial<Settings>
      // Existing desktop installations only stored backend_url. Treat an
      // explicitly persisted legacy address as configured without rewriting it.
      this.cached = {
        ...defaults,
        ...parsed,
        server_configured: parsed.server_configured ?? Boolean(parsed.backend_url?.trim()),
      }
    } catch {
      this.cached = { ...defaults }
    }
    return this.get()
  }

  async update(next: Settings): Promise<Settings> {
    this.cached = { ...defaults, ...next }
    await mkdir(dirname(this.path()), { recursive: true })
    await writeFile(this.path(), JSON.stringify(this.cached, null, 2), { mode: 0o600 })
    return this.get()
  }

  resolveAgentWs(): string {
    const settings = this.get()
    if (settings.backend_url.trim()) return agentWebSocketUrl(settings.backend_url)
    return settings.agent_ws_url.trim()
  }

  private path(): string {
    return join(app.getPath('userData'), 'settings.json')
  }
}
