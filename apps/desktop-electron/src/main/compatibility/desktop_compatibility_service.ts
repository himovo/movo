import { app } from 'electron'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { SettingsStore } from '../settings/store'
import { assessCompatibility, type CompatibilityAssessment, type ReleaseIdentity } from './assessment'

type State = { current: CompatibilityAssessment; candidate?: CompatibilityAssessment }

type LocalRelease = ReleaseIdentity & { built_at?: string }

function localRelease(): LocalRelease {
  const path = app.isPackaged
    ? resolve(process.resourcesPath, 'desktop-release.json')
    : resolve(app.getAppPath(), 'build/desktop-release.json')
  try {
    const data = JSON.parse(readFileSync(path, 'utf8'))
    return { source_revision: String(data.source_revision || ''), source_version: String(data.source_version || ''), built_at: String(data.built_at || '') }
  } catch { return { source_revision: '', source_version: '' } }
}

export class DesktopCompatibilityService {
  private readonly listeners = new Set<(state: State) => void>()
  private readonly release = localRelease()
  private serverRelease: ReleaseIdentity | null = null
  private candidateRelease: ReleaseIdentity | null = null
  private candidateVersion = ''
  private stateValue: State = { current: { level: 'unconfigured', desktop_version: app.getVersion(), checked_at: 0 } }
  private generation = 0

  constructor(private readonly settings: SettingsStore, private readonly fetcher: typeof fetch = fetch) {}

  state(): State { return { current: { ...this.stateValue.current }, ...(this.stateValue.candidate ? { candidate: { ...this.stateValue.candidate } } : {}) } }
  releaseIdentity(): { frontend: LocalRelease; backend: ReleaseIdentity | null } {
    return { frontend: { ...this.release }, backend: this.serverRelease ? { ...this.serverRelease } : null }
  }
  onState(listener: (state: State) => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener) }

  async refresh(): Promise<State> {
    const generation = ++this.generation
    const base = this.settings.get().backend_url.trim().replace(/\/$/, '')
    if (!base) {
      this.serverRelease = null
      this.publish({ current: { level: 'unconfigured', desktop_version: app.getVersion(), checked_at: Date.now() } })
      return this.state()
    }
    let assessment: CompatibilityAssessment
    let serverRelease: ReleaseIdentity | null = null
    try {
      const response = await this.fetcher(`${base}/api/desktop/release`, { signal: AbortSignal.timeout(10_000) })
      if (response.status === 404) {
        assessment = assessCompatibility(this.release, null, app.getVersion())
      } else if (!response.ok) {
        throw new Error(`Release probe failed (${response.status})`)
      } else {
        const data = await response.json() as Record<string, unknown>
        serverRelease = { source_revision: String(data.source_revision || ''), source_version: String(data.source_version || '') }
        assessment = assessCompatibility(this.release, serverRelease, app.getVersion())
      }
    } catch {
      assessment = { level: 'unavailable', desktop_version: app.getVersion(), checked_at: Date.now() }
    }
    if (generation !== this.generation) return this.state()
    this.serverRelease = serverRelease
    this.publish({ current: assessment, ...(this.candidateVersion ? { candidate: this.candidateAssessment() } : {}) })
    return this.state()
  }

  async checkCandidate(version: string, feedUrl: string): Promise<State> {
    this.candidateVersion = version
    this.candidateRelease = null
    this.publish({ ...this.stateValue, candidate: this.candidateAssessment() })
    await this.refresh()
    let release: ReleaseIdentity | null = null
    try {
      const response = await this.fetcher(`${feedUrl.replace(/\/$/, '')}/desktop-release-${encodeURIComponent(version)}.json`, {
        signal: AbortSignal.timeout(10_000),
      })
      if (response.ok) {
        const data = await response.json() as Record<string, unknown>
        if (data.desktop_version === version) {
          release = { source_revision: String(data.source_revision || ''), source_version: String(data.source_version || '') }
        }
      }
    } catch { /* Candidate metadata is advisory. */ }
    if (this.candidateVersion !== version) return this.state()
    this.candidateRelease = release
    this.publish({ ...this.stateValue, candidate: this.candidateAssessment() })
    return this.state()
  }

  private candidateAssessment(): CompatibilityAssessment {
    if (!this.candidateRelease || !this.serverRelease) {
      return { level: this.stateValue.current.level === 'legacy' ? 'legacy' : 'unverified', desktop_version: this.candidateVersion, checked_at: Date.now() }
    }
    return assessCompatibility(this.candidateRelease, this.serverRelease, this.candidateVersion)
  }

  private publish(state: State): void {
    this.stateValue = state
    for (const listener of this.listeners) listener(this.state())
  }
}
