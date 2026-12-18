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
  connectors: PublicSsoConnector[]
  allowPasswordLogin: boolean
  autoRedirectSso: boolean
  defaultSsoConnectorId: string
}

export interface SsoExchangeResult {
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
    return {
      mainId: String(data?.mainId || ''),
      connectors: Array.isArray(data?.connectors) ? data.connectors : [],
      allowPasswordLogin: data?.allowPasswordLogin !== false,
      autoRedirectSso: Boolean(data?.autoRedirectSso),
      defaultSsoConnectorId: String(data?.defaultSsoConnectorId || ''),
    }
  } catch {
    return {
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
  options?: { sessionId?: string; redirectPath?: string },
): Promise<{ ok: boolean; authorizeUrl?: string; message?: string }> {
  try {
    const response = await client.get(`/auth/sso/${encodeURIComponent(connectorId)}/authorize`, {
      params: {
        mode: 'json',
        sessionId: options?.sessionId || undefined,
        redirectPath: options?.redirectPath || undefined,
      },
    })
    const payload = response.data
    const url = payload?.data?.authorizeUrl
    if (payload?.code === 0 && url) {
      return { ok: true, authorizeUrl: String(url) }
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
