import { readJsonResponse } from '../json_response'
import type { DshNativeSession } from '../../../shared/native_session_contracts'
import type { SettingsStore } from '../../settings/store'
import type { DeviceIdentityStore } from '../device_identity'
import { apiErrorMessage } from '../http_error'

export interface NativeSessionCommitPayload {
  runtime_id: string
  kernel_session_id: string
  preset_id: 'askai-desktop-native'
  profile_version: string
  model_instance_id: string
  sandbox_dir: string
}

export class NativeBindingAdapter {
  constructor(
    private readonly settings: SettingsStore,
    private readonly deviceIdentity: DeviceIdentityStore,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  async commit(
    session: NativeSessionCommitPayload,
    title: string,
  ): Promise<{ conversation_id: string; binding_id: string }> {
    const current = this.settings.get()
    const base = current.backend_url.trim().replace(/\/$/, '')
    if (!base || !current.auth_token.trim()) {
      throw new Error('authenticated MOVO backend is required')
    }
    const response = await this.fetcher(`${base}/api/desktop/dsh/native-sessions/commit`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${current.auth_token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        runtime_id: session.runtime_id,
        kernel_session_id: session.kernel_session_id,
        profile_version: session.profile_version,
        model_instance_id: session.model_instance_id,
        device_id: await this.deviceIdentity.get(),
        title,
      }),
    })
    const payload = await readJsonResponse<Record<string, any>>(response, 'Native binding request')
    if (!response.ok || payload?.code !== 0) {
      throw new Error(apiErrorMessage(payload, `Native session binding failed (${response.status})`))
    }
    return payload.data as { conversation_id: string; binding_id: string }
  }

  async resolve(conversationId: string): Promise<DshNativeSession | null> {
    const current = this.settings.get()
    const base = current.backend_url.trim().replace(/\/$/, '')
    if (!base || !current.auth_token.trim()) {
      throw new Error('authenticated MOVO backend is required')
    }
    const deviceId = await this.deviceIdentity.get()
    const response = await this.fetcher(
      `${base}/api/desktop/dsh/conversations/${encodeURIComponent(conversationId)}/binding?device_id=${encodeURIComponent(deviceId)}`,
      { headers: { authorization: `Bearer ${current.auth_token}` } },
    )
    const payload = await readJsonResponse<Record<string, any>>(response, 'Native binding request')
    if (!response.ok || payload?.code !== 0) {
      throw new Error(apiErrorMessage(payload, `Native binding lookup failed (${response.status})`))
    }
    const data = payload.data as Record<string, any> | null
    if (!data || data.preset_id !== 'askai-desktop-native') return null
    return {
      runtime_id: String(data.runtime_id || ''),
      kernel_session_id: String(data.kernel_session_id || ''),
      preset_id: 'askai-desktop-native',
      profile_version: String(data.profile_version || ''),
      model_instance_id: String(data.model_instance_id || ''),
      conversation_id: String(data.conversation_id || conversationId),
      binding_id: String(data.binding_id || ''),
      sandbox_dir: '',
    }
  }
}
