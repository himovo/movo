import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { capabilities } from '../platform'
import { isDingTalkWebView, isWeComWebView } from '../utils/dingtalkJsSdk'
import { isFeishuWebView } from '../utils/feishuJsSdk'

const MOBILE_BREAKPOINT_PX = 768

function detectMobileWidth(): boolean {
  if (capabilities.isDesktop || typeof window === 'undefined') return false
  return window.innerWidth < MOBILE_BREAKPOINT_PX
}

export function isEmbeddedWorkbenchWebView(): boolean {
  return isFeishuWebView() || isDingTalkWebView() || isWeComWebView()
}

export function useMobileViewport() {
  const isMobile = ref<boolean>(detectMobileWidth())
  const isEmbeddedWorkbench = computed<boolean>(() => isEmbeddedWorkbenchWebView())
  const hideMobileLogout = computed<boolean>(() => isMobile.value && isEmbeddedWorkbench.value)

  let mediaQuery: MediaQueryList | null = null

  function syncViewport() {
    isMobile.value = detectMobileWidth()
  }

  watch(
    isMobile,
    (mobile) => {
      if (typeof document !== 'undefined') {
        document.documentElement.classList.toggle('platform-mobile', mobile)
      }
    },
    { immediate: true },
  )

  onMounted(() => {
    syncViewport()
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      mediaQuery = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT_PX - 1}px)`)
      mediaQuery.addEventListener?.('change', syncViewport)
    }
    window.addEventListener('resize', syncViewport)
  })

  onBeforeUnmount(() => {
    mediaQuery?.removeEventListener?.('change', syncViewport)
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', syncViewport)
    }
    if (typeof document !== 'undefined') {
      document.documentElement.classList.remove('platform-mobile')
    }
  })

  return {
    isMobile,
    isEmbeddedWorkbench,
    hideMobileLogout,
  }
}
