declare global {
  interface Window {
    tt?: {
      requestAccess?: (opts: {
        appID: string
        scopeList: string[]
        success: (res: { code: string }) => void
        fail: (err: { errno?: number; errString?: string }) => void
      }) => void
      requestAuthCode?: (opts: {
        appId: string
        success: (res: { code: string }) => void
        fail: (err: unknown) => void
      }) => void
    }
    h5sdk?: {
      ready: (cb: () => void) => void
    }
  }
}

const FEISHU_JSSDK_URL = 'https://lf1-cdn-tos.bytegoofy.com/goofy/ee/lark/h5jssdk/js_sdk/h5-js-sdk-1.5.26.js'
let sdkPromise: Promise<boolean> | null = null

export function isFeishuWebView(): boolean {
  if (typeof navigator === 'undefined') return false
  return /Feishu|Lark/i.test(navigator.userAgent || '')
}

function loadFeishuSdkScript(timeoutMs = 2500): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false)
  if (window.tt && (window.tt.requestAccess || window.tt.requestAuthCode)) {
    return Promise.resolve(true)
  }
  if (sdkPromise) return sdkPromise

  sdkPromise = new Promise<boolean>((resolve) => {
    const timer = window.setTimeout(() => resolve(false), timeoutMs)
    const script = document.createElement('script')
    script.src = FEISHU_JSSDK_URL
    script.async = true
    script.onload = () => {
      window.clearTimeout(timer)
      resolve(Boolean(window.tt || window.h5sdk))
    }
    script.onerror = () => {
      window.clearTimeout(timer)
      resolve(false)
    }
    document.head.appendChild(script)
  })
  return sdkPromise
}

export async function requestFeishuWorkbenchCode(appId: string, timeoutMs = 4000): Promise<string | null> {
  if (!appId || !isFeishuWebView()) return null
  const loaded = await loadFeishuSdkScript()
  if (!loaded) return null

  return new Promise<string | null>((resolve) => {
    let settled = false
    const finish = (code: string | null) => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      resolve(code)
    }
    const timer = window.setTimeout(() => finish(null), timeoutMs)

    const fallbackLegacy = () => {
      const invokeLegacy = () => {
        if (!window.tt?.requestAuthCode) {
          finish(null)
          return
        }
        window.tt.requestAuthCode({
          appId,
          success: (res) => finish(res?.code || null),
          fail: () => finish(null),
        })
      }
      if (window.h5sdk?.ready) {
        window.h5sdk.ready(invokeLegacy)
      } else {
        invokeLegacy()
      }
    }

    if (window.tt?.requestAccess) {
      window.tt.requestAccess({
        appID: appId,
        scopeList: [],
        success: (res) => finish(res?.code || null),
        fail: (err) => {
          if (err?.errno === 103) {
            fallbackLegacy()
          } else {
            finish(null)
          }
        },
      })
    } else {
      fallbackLegacy()
    }
  })
}
