import { readJsonResponse } from './json_response'
import type { SettingsStore } from '../settings/store'
import { apiErrorMessage } from './http_error'
import { bindDesktopGatewayUrls } from './desktop_gateway_urls'

export interface DesktopRuntimeProfile {
  tenant_id?: string
  profile_version: string
  model_instance_id: string
  model_profile: {
    gatewayUrl: string
    accessToken: string
    toolProfile?: { accessToken: string }
    [key: string]: unknown
  }
}

export class DesktopRuntimeProfileClient {
  constructor(private readonly settings: SettingsStore, private readonly fetcher: typeof fetch = fetch) {}

  async prepare(modelId?: string, profileVersion?: string, localWorkspace = false): Promise<DesktopRuntimeProfile> {
    const settings = this.settings.get()
    const base = settings.backend_url.trim().replace(/\/$/, '')
    if (!base) throw new Error('MOVO backend URL is not configured')
    if (!settings.auth_token.trim()) throw new Error('desktop authentication is required')
    let response: Response
    try {
      response = await this.fetcher(`${base}/api/desktop/dsh/runtime-profile`, {
        method: 'POST',
        headers: { authorization: `Bearer ${settings.auth_token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ modelId: modelId || null, profileVersion: profileVersion || null, localWorkspace }),
        signal: AbortSignal.timeout(30_000),
      })
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') {
        throw new Error('MOVO Runtime Profile request timed out after 30 seconds')
      }
      throw error
    }
    if (response.status === 401) {
      throw new Error(settings.language === 'en'
        ? '[MOVO_AUTH_EXPIRED] MOVO desktop sign-in has expired. Sign in again, then choose the folder again.'
        : '[MOVO_AUTH_EXPIRED] MOVO 桌面端登录已失效，请重新登录后再选择文件夹。')
    }
    const payload = await readJsonResponse(response, 'Runtime Profile request')
    if (!response.ok || payload?.code !== 0) {
      throw new Error(apiErrorMessage(payload, `Runtime Profile request failed (${response.status})`))
    }
    const data = payload.data as Partial<DesktopRuntimeProfile>
    if (!data?.profile_version || !data.model_instance_id || !data.model_profile) {
      throw new Error('MOVO returned an invalid desktop Runtime Profile')
    }
    return {
      ...data,
      model_profile: bindDesktopGatewayUrls(data.model_profile, base),
    } as DesktopRuntimeProfile
  }
}
