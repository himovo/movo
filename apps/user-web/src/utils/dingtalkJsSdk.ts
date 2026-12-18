declare global {
  interface Window {
    dd?: {
      ready?: (cb: () => void) => void
      runtime?: {
        permission?: {
          requestAuthCode?: (opts: {
            corpId: string
            onSuccess: (info: { code?: string }) => void
            onFail: (err: unknown) => void
          }) => void
        }
      }
    }
  }
}

const DINGTALK_JSAPI_URL = 'https://g.alicdn.com/dingding/dingtalk-jsapi/3.0.25/dingtalk.open.js'
let dingSdkPromise: Promise<boolean> | null = null

export function isDingTalkWebView(): boolean {
  if (typeof navigator === 'undefined') return false
  return /DingTalk/i.test(navigator.userAgent || '')
}

export function isWeComWebView(): boolean {
  if (typeof navigator === 'undefined') return false
  return /wxwork/i.test(navigator.userAgent || '')
}

function loadDingTalkSdkScript(timeoutMs = 2800): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false)
  if (window.dd?.runtime?.permission?.requestAuthCode) {
    return Promise.resolve(true)
  }
  if (dingSdkPromise) return dingSdkPromise

  dingSdkPromise = new Promise<boolean>((resolve) => {
    const timer = window.setTimeout(() => resolve(false), timeoutMs)
    const script = document.createElement('script')
    script.src = DINGTALK_JSAPI_URL
    script.async = true
    script.onload = () => {
      window.clearTimeout(timer)
      resolve(Boolean(window.dd?.runtime?.permission?.requestAuthCode))
    }
    script.onerror = () => {
      window.clearTimeout(timer)
      resolve(false)
    }
    document.head.appendChild(script)
  })
  return dingSdkPromise
}

export async function requestDingTalkWorkbenchCode(corpId: string, timeoutMs = 4000): Promise<string | null> {
  if (!corpId || !isDingTalkWebView()) return null
  const loaded = await loadDingTalkSdkScript()
  if (!loaded || !window.dd?.runtime?.permission?.requestAuthCode) return null

  return new Promise<string | null>((resolve) => {
    let settled = false
    const finish = (code: string | null) => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      resolve(code)
    }
    const timer = window.setTimeout(() => finish(null), timeoutMs)

    const invoke = () => {
      window.dd?.runtime?.permission?.requestAuthCode?.({
        corpId,
        onSuccess: (info) => finish(info?.code || null),
        onFail: () => finish(null),
      })
    }

    if (window.dd?.ready) {
      window.dd.ready(invoke)
    } else {
      invoke()
    }
  })
}
