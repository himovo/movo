import axios from 'axios'
import { t } from '../composables/i18n'
import { authResponseText } from './authResponseText'
import type { UserProfile } from './auth'

const client = axios.create({
  baseURL: '/askai-api/api',
  timeout: 15000,
})

export interface PublicSsoConnector {
  id: string
  mainId: string
  provider: string
  name: string
  appId: string
  clientId?: string
  corpId?: string
  agentId?: string
  domain: string
  loginMode?: 'redirect' | 'credentials'
  workbenchAutoLogin: boolean
  showOnLoginPage: boolean
}

export interface PublicSsoProvidersPayload {
  mainId: string
  unavailable?: boolean
  connectors: PublicSsoConnector[]
  allowPasswordLogin: boolean
  autoRedirectSso: boolean
  defaultSsoConnectorId: string
}

export interface SsoExchangeResult {
  passwordRecovery?: { ticket: string; login: string }
  ok: boolean
  token?: string
  profile?: UserProfile
  redirectSessionId?: string
  redirectPath?: string
  message?: string
}

export async function fetchSsoProviders(mainId = '', connectorId = ''): Promise<PublicSsoProvidersPayload> {
  try {
    const response = await client.get('/auth/sso/providers', {
      params: { mainId: mainId || undefined, connectorId: connectorId || undefined },
    })
    const data = response.data?.data
    if (response.data?.code !== 0 || !Array.isArray(data?.connectors)) throw new Error('Invalid SSO catalog')
    return {
      mainId: String(data?.mainId || ''),
      connectors: data.connectors,
      allowPasswordLogin: data?.allowPasswordLogin !== false,
      autoRedirectSso: Boolean(data?.autoRedirectSso),
      defaultSsoConnectorId: String(data?.defaultSsoConnectorId || ''),
    }
  } catch (error) {
    const legacy = axios.isAxiosError(error) && [404, 405].includes(error.response?.status || 0)
    return {
      unavailable: !legacy,
      mainId: '',
      connectors: [],
      allowPasswordLogin: true,
      autoRedirectSso: false,
      defaultSsoConnectorId: '',
    }
  }
}

export async function fetchSsoAuthorizeUrl(
  connectorId: string,
  options?: { sessionId?: string; redirectPath?: string; purpose?: 'reset' },
): Promise<{ ok: boolean; authorizeUrl?: string; state?: string; message?: string }> {
  try {
    const response = await client.get(`/auth/sso/${encodeURIComponent(connectorId)}/authorize`, {
      params: {
        mode: 'json',
        purpose: options?.purpose,
        sessionId: options?.sessionId || undefined,
        redirectPath: options?.redirectPath || undefined,
      },
    })
    const payload = response.data
    const url = payload?.data?.authorizeUrl
    if (payload?.code === 0 && url) {
      return { ok: true, authorizeUrl: String(url), state: String(payload.data.state || '') }
    }
    return { ok: false, message: authResponseText(payload?.message, 'login.sso.failed') }
  } catch (error: any) {
    return { ok: false, message: authResponseText(error?.response?.data?.message || error?.message, 'login.sso.failed') }
  }
}

export async function exchangeSsoCode(params: {
  code: string
  state?: string
  connectorId?: string
  mainId?: string
  sessionId?: string
}): Promise<SsoExchangeResult> {
  try {
    const response = await client.post('/auth/sso/exchange', params)
    const payload = response.data
    if (payload?.code === 0 && payload.data?.passwordRecovery?.ticket) {
      return { ok: true, passwordRecovery: payload.data.passwordRecovery }
    }
    if (payload?.code !== 0 || !payload?.data?.token) {
      return { ok: false, message: authResponseText(payload?.message, 'login.sso.failed') }
    }
    return {
      ok: true,
      token: String(payload.data.token),
      profile: payload.data.profile,
      redirectSessionId: String(payload.data.redirectSessionId || ''),
      redirectPath: String(payload.data.redirectPath || ''),
    }
  } catch (error: any) {
    return {
      ok: false,
      message: authResponseText(error?.response?.data?.message || error?.message, 'login.sso.failed'),
    }
  }
}

export async function loginWithLdapSso(params: {
  connectorId: string
  username: string
  password: string
  mainId?: string
}): Promise<SsoExchangeResult> {
  try {
    const response = await client.post(`/auth/sso/ldap/${encodeURIComponent(params.connectorId)}/login`, {
      username: params.username,
      password: params.password,
      mainId: params.mainId || '',
    })
    const payload = response.data
    if (payload?.code !== 0 || !payload?.data?.token) {
      return { ok: false, message: authResponseText(payload?.message, 'login.sso.failed') }
    }
    return {
      ok: true,
      token: String(payload.data.token),
      profile: payload.data.profile,
    }
  } catch (error: any) {
    return {
      ok: false,
      message: authResponseText(error?.response?.data?.message || error?.message, 'login.sso.failed'),
    }
  }
}
