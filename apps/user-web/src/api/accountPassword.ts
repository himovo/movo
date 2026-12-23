import { createApiClient } from './client'
import { notifyAuthExpired } from './authExpiry'

const client = createApiClient({ baseURL: '/askai-api/api', timeout: 15000 })
// One-shot hint for the immediate re-login. Never persist it across servers.
let enrolledLogin = ''
export function takeEnrolledLogin(): string {
  const login = enrolledLogin
  enrolledLogin = ''
  return login
}

export async function changePassword(token: string, currentPassword: string | null, newPassword: string, loginName?: string): Promise<void> {
  try {
    const config = { headers: { Authorization: `Bearer ${token}` } }
    const response = currentPassword === null
      ? await client.post('/auth/password/setup', { newPassword, loginName }, config)
      : await client.post('/auth/password/change', { currentPassword, newPassword }, config)
    if (response.data?.code !== 0) throw new Error('Password update failed')
    if (currentPassword === null) enrolledLogin = response.data.data?.login || ''
  } catch (error: any) {
    if (error.response?.status === 401) notifyAuthExpired()
    throw new Error(typeof error.response?.data?.detail === 'string' ? error.response.data.detail : 'password_change_failed')
  }
}

export type PasswordStatus = {
  mode: 'setup' | 'change' | 'reauth' | 'disabled' | 'unavailable'
  login?: string
  chooseLogin?: boolean
  resetConnectorId?: string
}

export async function getPasswordStatus(token: string): Promise<PasswordStatus> {
  try {
    const response = await client.get('/auth/password/status', { headers: { Authorization: `Bearer ${token}` } })
    if (!response.data?.data?.mode) throw new Error('Invalid password status')
    return response.data.data
  } catch (error: any) {
    if (error.response?.status === 401) notifyAuthExpired()
    if (error.response?.status === 404) return { mode: 'change' }
    throw error
  }
}
