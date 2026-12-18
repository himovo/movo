import { createApiClient } from './client'
import { notifyAuthExpired } from './authExpiry'

const client = createApiClient({ baseURL: '/askai-api/api', timeout: 15000 })
export async function changePassword(token: string, currentPassword: string, newPassword: string): Promise<void> {
  try {
    await client.post('/auth/password/change', { currentPassword, newPassword }, { headers: { Authorization: `Bearer ${token}` } })
  } catch (error: any) {
    if (error.response?.status === 401) notifyAuthExpired()
    throw new Error(typeof error.response?.data?.detail === 'string' ? error.response.data.detail : 'password_change_failed')
  }
}
