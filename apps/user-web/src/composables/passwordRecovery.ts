import { ref } from 'vue'
import { createApiClient } from '../api/client'
import { notifyAuthExpired } from '../api/authExpiry'
import { exchangeSsoCode, fetchSsoAuthorizeUrl, type SsoExchangeResult } from '../api/sso'
import { capabilities } from '../platform'
import { completeDesktopSso } from './desktop/desktopSso'

const client = createApiClient({ baseURL: '/askai-api/api', timeout: 15000 })
const key = 'movo_password_reset_state'
export const recovery = ref<SsoExchangeResult['passwordRecovery']>()
export const recoveryError = ref(false)
export const recoveredLogin = ref('')

function accept(result: SsoExchangeResult, expected?: string) {
  if (!result.passwordRecovery || (expected && result.passwordRecovery.login !== expected)) {
    recoveryError.value = true
    return
  }
  recovery.value = result.passwordRecovery
}

export async function beginRecovery(connectorId: string, expected?: string) {
  recoveryError.value = false
  try {
    const auth = await fetchSsoAuthorizeUrl(connectorId, { purpose: 'reset' })
    if (!auth.authorizeUrl || !auth.state?.startsWith('reset_')) throw new Error('Reset unavailable')
    if (capabilities.isDesktop) {
      const result = await completeDesktopSso(auth.authorizeUrl, auth.state)
      if (result) accept(result, expected)
    } else {
      sessionStorage.setItem(key, JSON.stringify({ state: auth.state, expected }))
      window.location.assign(auth.authorizeUrl)
    }
  } catch {
    recoveryError.value = true
  }
}

export async function finishWebRecovery(state: string, code: string) {
  try {
    const pending = JSON.parse(sessionStorage.getItem(key) || '{}')
    sessionStorage.removeItem(key)
    if (!code || pending.state !== state) throw new Error('Unexpected recovery callback')
    accept(await exchangeSsoCode({ state, code }), pending.expected)
  } catch {
    recoveryError.value = true
  }
}

export async function resetPassword(newPassword: string) {
  const proof = recovery.value
  if (!proof) throw new Error('password_recovery_denied')
  try {
    const response = await client.post('/auth/password/reset', { ticket: proof.ticket, newPassword })
    if (response.data?.code !== 0) throw new Error('Reset failed')
    recoveredLogin.value = response.data.data.login
    notifyAuthExpired()
  } catch {
    recoveryError.value = true
    throw new Error('password_recovery_denied')
  } finally {
    recovery.value = undefined
  }
}
