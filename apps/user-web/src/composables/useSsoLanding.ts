import { finishWebRecovery } from './passwordRecovery'
import { scheduleDesktopSso } from './desktop/desktopSso'
import { capabilities } from '../platform'
import { ref } from 'vue'
import type { UserProfile } from '../api/auth'
import { exchangeSsoCode, fetchSsoAuthorizeUrl, fetchSsoProviders } from '../api/sso'
import { isDingTalkWebView, isWeComWebView, requestDingTalkWorkbenchCode } from '../utils/dingtalkJsSdk'
import { isFeishuWebView, requestFeishuWorkbenchCode } from '../utils/feishuJsSdk'

const TENANT_HINT_STORAGE_KEY = 'movo_sso_tenant_hint'

export function getStoredSsoTenantHint(): string {
  if (typeof window === 'undefined') return ''
  const fromQuery = new URLSearchParams(window.location.search).get('tenant') || ''
  if (fromQuery) return fromQuery
  try {
    return sessionStorage.getItem(TENANT_HINT_STORAGE_KEY) || ''
  } catch {
    return ''
  }
}

export function useSsoLanding(options: {
  onLoginSuccess: (payload: { token: string; username: string; profile?: UserProfile }) => Promise<unknown> | unknown
  selectSession: (sessionId: string) => Promise<unknown>
  showError: (message: string) => void
}) {
  const ssoSigningIn = ref(false)
  let captured = {
    code: '',
    state: '',
    connectorId: '',
    tenant: '',
    sessionId: '',
    localOnly: false,
    hasInvite: false,
  }

  function captureSsoUrlParams(): void {
    if (typeof window === 'undefined') return
    const url = new URL(window.location.href)
    const params = url.searchParams
    const tenant = params.get('tenant') || ''
    if (tenant) {
      try {
        sessionStorage.setItem(TENANT_HINT_STORAGE_KEY, tenant)
      } catch {
        // Ignore storage errors in restricted webviews.
      }
    }
    captured = {
      code: params.get('code') || params.get('authCode') || params.get('ticket') || '',
      state: params.get('state') || '',
      connectorId: params.get('sso_connector') || '',
      tenant: tenant || getStoredSsoTenantHint(),
      sessionId: params.get('session_id') || '',
      localOnly: params.get('local') === '1',
      hasInvite: params.has('invite_code') || params.has('inviteCode'),
    }

    let dirty = false
    for (const key of ['code', 'authCode', 'ticket', 'state', 'sso_connector', 'session_id']) {
      if (params.has(key)) {
        params.delete(key)
        dirty = true
      }
    }
    if (dirty) {
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
    }
  }

  async function openDeepLinkSession(sessionId: string): Promise<void> {
    if (!sessionId) return
    await options.selectSession(sessionId).catch(() => {})
  }

  async function completeCodeLogin(res: Awaited<ReturnType<typeof exchangeSsoCode>>, fallbackUser: string) {
    if (!res.ok || !res.token) return false
    const displayUser = String(res.profile?.username || res.profile?.name || fallbackUser)
    await options.onLoginSuccess({ token: res.token, username: displayUser, profile: res.profile })
    const targetSession = res.redirectSessionId || captured.sessionId
    if (targetSession) {
      await openDeepLinkSession(targetSession)
    }
    return true
  }

  async function processSsoStartup(hasExistingToken: boolean): Promise<'authenticated' | 'redirecting' | 'none'> {
    if (captured.state.startsWith('reset_')) {
      await finishWebRecovery(captured.state, captured.code)
      return 'none'
    }
    if (captured.code && captured.state) {
      ssoSigningIn.value = true
      try {
        const res = await exchangeSsoCode({
          code: captured.code,
          state: captured.state,
          sessionId: captured.sessionId,
        })
        if (await completeCodeLogin(res, 'sso_user')) {
          return 'authenticated'
        }
        if (res.message) options.showError(res.message)
        return 'none'
      } finally {
        ssoSigningIn.value = false
      }
    }

    if (hasExistingToken) {
      if (captured.sessionId) {
        void openDeepLinkSession(captured.sessionId)
      }
      return 'none'
    }

    if (captured.localOnly || captured.hasInvite) {
      return 'none'
    }

    // Keep callback and session deep links above, but never navigate the desktop main window.
    if (capabilities.isDesktop) {
      scheduleDesktopSso()
      return 'none'
    }

    const inFeishu = isFeishuWebView()
    const inDingTalk = isDingTalkWebView()
    const inWeCom = isWeComWebView()
    const inWorkbench = inFeishu || inDingTalk || inWeCom

    if (!captured.connectorId && !inWorkbench && !captured.tenant) {
      const probe = await fetchSsoProviders('', '')
      if (!probe.autoRedirectSso || !probe.defaultSsoConnectorId) {
        return 'none'
      }
      const targetDef = probe.connectors.find((c) => c.id === probe.defaultSsoConnectorId)
      if (targetDef?.loginMode === 'credentials') {
        return 'none'
      }
      const authUrl = await fetchSsoAuthorizeUrl(probe.defaultSsoConnectorId, { sessionId: captured.sessionId })
      if (authUrl.ok && authUrl.authorizeUrl) {
        ssoSigningIn.value = true
        window.location.replace(authUrl.authorizeUrl)
        return 'redirecting'
      }
      return 'none'
    }

    const catalog = await fetchSsoProviders(captured.tenant, captured.connectorId)
    const target =
      catalog.connectors.find((c) => c.id === captured.connectorId) ||
      (inFeishu ? catalog.connectors.find((c) => c.provider === 'feishu' && c.workbenchAutoLogin) : undefined) ||
      (inDingTalk ? catalog.connectors.find((c) => c.provider === 'dingtalk' && c.workbenchAutoLogin) : undefined) ||
      (inWeCom ? catalog.connectors.find((c) => c.provider === 'wecom' && c.workbenchAutoLogin) : undefined) ||
      (catalog.autoRedirectSso
        ? catalog.connectors.find((c) => c.id === catalog.defaultSsoConnectorId) || catalog.connectors[0]
        : undefined)

    if (!target || target.loginMode === 'credentials') return 'none'

    if (target.provider === 'feishu' && inFeishu && target.workbenchAutoLogin && target.appId) {
      ssoSigningIn.value = true
      try {
        const jsCode = await requestFeishuWorkbenchCode(target.appId)
        if (jsCode) {
          const res = await exchangeSsoCode({
            code: jsCode,
            connectorId: target.id,
            mainId: target.mainId,
            sessionId: captured.sessionId,
          })
          if (await completeCodeLogin(res, 'feishu_user')) {
            return 'authenticated'
          }
          if (res.message) {
            options.showError(res.message)
            return 'none'
          }
        }
      } finally {
        ssoSigningIn.value = false
      }
    }

    if (target.provider === 'dingtalk' && inDingTalk && target.workbenchAutoLogin && target.corpId) {
      ssoSigningIn.value = true
      try {
        const dtCode = await requestDingTalkWorkbenchCode(target.corpId)
        if (dtCode) {
          const res = await exchangeSsoCode({
            code: dtCode,
            connectorId: target.id,
            mainId: target.mainId,
            sessionId: captured.sessionId,
          })
          if (await completeCodeLogin(res, 'dingtalk_user')) {
            return 'authenticated'
          }
          if (res.message) {
            options.showError(res.message)
            return 'none'
          }
        }
      } finally {
        ssoSigningIn.value = false
      }
    }

    if (captured.connectorId || inWorkbench || catalog.autoRedirectSso) {
      const authUrl = await fetchSsoAuthorizeUrl(target.id, { sessionId: captured.sessionId })
      if (authUrl.ok && authUrl.authorizeUrl) {
        ssoSigningIn.value = true
        window.location.replace(authUrl.authorizeUrl)
        return 'redirecting'
      }
      if (authUrl.message) options.showError(authUrl.message)
    }
    return 'none'
  }

  return {
    ssoSigningIn,
    captureSsoUrlParams,
    processSsoStartup,
  }
}
