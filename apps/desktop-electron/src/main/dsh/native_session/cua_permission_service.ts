import type { CuaPermissionKind, CuaStatusSnapshot } from '../../../shared/native_session_contracts'
import type { DshRuntimeApiClient } from '../runtime_api_client'

export class CuaPermissionService {
  constructor(
    private readonly api: DshRuntimeApiClient,
    private readonly ensureRuntimeId: (modelId?: string) => Promise<string>,
    private readonly getLocale: () => string = () => 'en',
  ) {}

  async getStatus(modelId?: string): Promise<CuaStatusSnapshot> {
    if (process.platform !== 'darwin' && process.platform !== 'win32') {
      return {
        supported: false,
        platform: process.platform,
        provider: null,
        ptcPersistent: true,
        systemStatus: null,
        applications: { allowedApps: [], blockedApps: [], durable: true },
        applicationIcons: {},
      }
    }
    const runtimeId = await this.ensureRuntimeId(modelId)
    return await this.api.request<CuaStatusSnapshot>(`/v1/runtimes/${runtimeId}/cua/status`)
  }

  async requestPermission(
    permission: CuaPermissionKind,
    locale?: string,
    modelId?: string,
  ): Promise<{ systemStatus: Record<string, unknown> }> {
    const runtimeId = await this.ensureRuntimeId(modelId)
    return await this.api.request(`/v1/runtimes/${runtimeId}/cua/request-permission`, {
      method: 'POST',
      body: { permission, locale: locale || this.getLocale() },
    })
  }

  async openSettings(
    permission: CuaPermissionKind,
    locale?: string,
    modelId?: string,
  ): Promise<{ opened: boolean }> {
    const runtimeId = await this.ensureRuntimeId(modelId)
    return await this.api.request(`/v1/runtimes/${runtimeId}/cua/open-settings`, {
      method: 'POST',
      body: { permission, locale: locale || this.getLocale() },
    })
  }

  async revokeApplication(id: string, modelId?: string): Promise<{ revoked: boolean }> {
    const runtimeId = await this.ensureRuntimeId(modelId)
    return await this.api.request(`/v1/runtimes/${runtimeId}/cua/revoke`, {
      method: 'POST',
      body: { id },
    })
  }

  async retryApplicationApproval(id: string, modelId?: string): Promise<{ cleared: boolean }> {
    const runtimeId = await this.ensureRuntimeId(modelId)
    return await this.api.request(`/v1/runtimes/${runtimeId}/cua/retry-approval`, {
      method: 'POST',
      body: { id },
    })
  }
}
