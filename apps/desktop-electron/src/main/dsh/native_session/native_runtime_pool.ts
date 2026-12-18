import { createHash } from 'node:crypto'
import type { DesktopRuntimeProfile, DesktopRuntimeProfileClient } from '../desktop_profile_client'
import type { DeviceIdentityStore } from '../device_identity'
import { RUNTIME_CREATION_TIMEOUT_MS, type DshRuntimeApiClient } from '../runtime_api_client'
import type { DshRuntimeLauncher } from '../runtime_launcher'
import { explainRuntimeProfileError } from '../runtime_profile_compatibility'
import { startWorkspaceRuntime } from '../workspace_runtime_start'
import { restoreLegacyNativeSession } from './legacy_session_restore'

export interface DesktopNativeOverlayEndpoint {
  browserCdpBaseUrl: string
  browserCdpToken: string
  enableCua: boolean
  cuaHelperPath?: string
}

export interface BoundNativeRuntime {
  generation: number
  runtimeId: string
  profile: DesktopRuntimeProfile
}

export class NativeRuntimePool {
  private readonly active = new Map<string, BoundNativeRuntime & { verifiedAt: number }>()
  private readonly pending = new Map<string, Promise<BoundNativeRuntime>>()
  private readonly pendingProfiles = new Map<string, Promise<DesktopRuntimeProfile>>()

  constructor(
    private readonly launcher: DshRuntimeLauncher,
    private readonly profiles: DesktopRuntimeProfileClient,
    private readonly deviceIdentity: DeviceIdentityStore,
    private readonly api: DshRuntimeApiClient,
    private readonly getOverlayEndpoint: () => DesktopNativeOverlayEndpoint,
    private readonly storageRoot?: string,
  ) {}

  clear(): void {
    this.active.clear()
    this.pending.clear()
    this.pendingProfiles.clear()
  }

  async isolationKey(profileVersion: string): Promise<string> {
    const deviceId = await this.deviceIdentity.get()
    return `desktop-native:${createHash('sha256').update(`${deviceId}:${profileVersion}`).digest('hex')}`
  }

  async restoreLegacySession(sessionId: string, profileVersion: string): Promise<void> {
    if (this.storageRoot) {
      await restoreLegacyNativeSession(this.storageRoot, await this.isolationKey(profileVersion), sessionId)
    }
  }

  async refreshCredentials(runtimeId: string, profile: DesktopRuntimeProfile): Promise<void> {
    const model = profile.model_profile
    if (!model.gatewayUrl || !model.accessToken) {
      throw new Error('Desktop Runtime Profile has no model credential')
    }
    await this.api.request(`/v1/runtimes/${runtimeId}/model-credential`, {
      method: 'PUT',
      body: { gatewayUrl: model.gatewayUrl, accessToken: model.accessToken },
    })
    if (model.toolProfile?.accessToken) {
      await this.api.request(`/v1/runtimes/${runtimeId}/tool-credential`, {
        method: 'PUT',
        body: { accessToken: model.toolProfile.accessToken },
      })
    }
  }

  async ensureRuntime(modelId?: string, profileVersion?: string): Promise<BoundNativeRuntime> {
    await startWorkspaceRuntime(this.launcher)
    const connection = this.launcher.connection()
    if (!connection) throw new Error('Local DSH Runtime did not become ready')
    const profile = await this.prepareProfileCoalesced(modelId, profileVersion)
    const cached = this.active.get(profile.profile_version)
    if (cached?.generation === connection.generation && Date.now() - cached.verifiedAt < 60_000) {
      const refreshed = { ...cached, profile }
      this.active.set(profile.profile_version, refreshed)
      return refreshed
    }
    const key = `${connection.generation}:${profile.profile_version}`
    const existing = this.pending.get(key)
    if (existing) {
      const runtime = await existing
      return { ...runtime, profile }
    }
    const operation = this.createForProfile(connection.generation, profile)
    this.pending.set(key, operation)
    try {
      return await operation
    } finally {
      if (this.pending.get(key) === operation) this.pending.delete(key)
    }
  }

  private async createForProfile(
    generation: number,
    profile: DesktopRuntimeProfile,
  ): Promise<BoundNativeRuntime> {
    const endpoint = this.getOverlayEndpoint()
    // Connection ports/tokens rotate on restart; durable session identity must not.
    const isolationKey = await this.isolationKey(profile.profile_version)

    const found = await this.api.request<{ runtime: { runtimeId: string; profileVersion: string } | null }>(
      `/v1/runtimes?isolationKey=${encodeURIComponent(isolationKey)}`,
    )
    let native = found.runtime
    if (!native) {
      try {
        native = await this.api.request<{ runtimeId: string; profileVersion: string }>('/v1/runtimes', {
          method: 'POST',
          timeoutMs: RUNTIME_CREATION_TIMEOUT_MS,
          body: {
            isolationKey,
            profileVersion: profile.profile_version,
            modelProfile: profile.model_profile,
            desktopNative: {
              enabled: true,
              browserCdpBaseUrl: endpoint.browserCdpBaseUrl,
              browserCdpToken: endpoint.browserCdpToken,
              enableCua: endpoint.enableCua,
              ...(endpoint.cuaHelperPath ? { cuaHelperPath: endpoint.cuaHelperPath } : {}),
            },
          },
        })
      } catch (error) {
        console.error('[desktop-native] runtime creation failed', this.launcher.diagnostics().join('\n'))
        throw explainRuntimeProfileError(error)
      }
    }
    if (native.profileVersion !== profile.profile_version) {
      throw new Error('Local Desktop Native Runtime is bound to another immutable profile')
    }
    const result = { generation, runtimeId: native.runtimeId, profile, verifiedAt: Date.now() }
    this.active.set(profile.profile_version, result)
    return result
  }

  private async prepareProfileCoalesced(
    modelId?: string,
    profileVersion?: string,
  ): Promise<DesktopRuntimeProfile> {
    const key = `${modelId || ''}:${profileVersion || ''}`
    const existing = this.pendingProfiles.get(key)
    if (existing) return await existing
    const op = this.profiles.prepare(modelId, profileVersion)
    this.pendingProfiles.set(key, op)
    try {
      return await op
    } finally {
      if (this.pendingProfiles.get(key) === op) this.pendingProfiles.delete(key)
    }
  }
}
