export interface ReleaseIdentity {
  source_revision: string
  source_version: string
}

export type CompatibilityLevel = 'aligned' | 'server-older' | 'client-older' | 'unverified' | 'legacy' | 'unavailable' | 'unconfigured'

export interface CompatibilityAssessment {
  level: CompatibilityLevel
  desktop_version: string
  server_version?: string
  checked_at: number
}

function versionParts(value: string): number[] | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(value)
  return match ? match.slice(1).map(Number) : null
}

export function assessCompatibility(client: ReleaseIdentity, server: ReleaseIdentity | null, desktopVersion: string): CompatibilityAssessment {
  const base = { desktop_version: desktopVersion, checked_at: Date.now() }
  if (!server) return { ...base, level: 'legacy' }
  const serverVersion = server.source_version || undefined
  if (client.source_revision && server.source_revision && client.source_revision === server.source_revision) {
    return { ...base, level: 'aligned', server_version: serverVersion }
  }
  const clientParts = versionParts(client.source_version)
  const serverParts = versionParts(server.source_version)
  if (clientParts && serverParts) {
    for (let index = 0; index < 3; index += 1) {
      if (serverParts[index] < clientParts[index]) return { ...base, level: 'server-older', server_version: serverVersion }
      if (serverParts[index] > clientParts[index]) return { ...base, level: 'client-older', server_version: serverVersion }
    }
  }
  return { ...base, level: 'unverified', server_version: serverVersion }
}
