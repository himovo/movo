import { mergeBrowserSessionState } from './browserSessionCache'
import { computed, onScopeDispose, ref, watch, type Ref } from 'vue'
import {
  hasNativeDesktopAutomation,
  nativeEmbeddedBrowser,
  type NativeBrowserBounds,
  type NativeBrowserSessionState,
} from '../../platform'

const sessionStates = ref<Record<string, NativeBrowserSessionState>>({})
let listenerCount = 0
let stopGlobalListener: (() => void) | null = null

function ensureGlobalListener(): void {
  listenerCount += 1
  if (stopGlobalListener || !hasNativeDesktopAutomation()) return
  stopGlobalListener = nativeEmbeddedBrowser.onState((incoming) => {
    if (!incoming?.sessionId) return
    sessionStates.value = mergeBrowserSessionState(sessionStates.value, incoming)
  })
}

function releaseGlobalListener(): void {
  listenerCount = Math.max(0, listenerCount - 1)
  if (listenerCount === 0 && stopGlobalListener) {
    stopGlobalListener()
    stopGlobalListener = null
  }
}

function fallbackState(sessionId: string): NativeBrowserSessionState {
  return {
    sessionId,
    open: false,
    visible: false,
    activeTabId: null,
    url: 'about:blank',
    title: '',
    loading: false,
    canGoBack: false,
    canGoForward: false,
    tabs: [],
  }
}

export function useEmbeddedBrowserPane(sessionIdRef: Ref<string | undefined>) {
  ensureGlobalListener()
  onScopeDispose(releaseGlobalListener)

  const normalizedId = computed(() => String(sessionIdRef.value || '').trim() || 'default')

  const state = computed<NativeBrowserSessionState>(() => {
    const direct = sessionStates.value[normalizedId.value]
    if (direct) return direct
    return fallbackState(normalizedId.value)
  })

  async function refresh(): Promise<void> {
    if (!hasNativeDesktopAutomation()) return
    const id = normalizedId.value
    const latest = await nativeEmbeddedBrowser.getState(id)
    sessionStates.value = { ...sessionStates.value, [id]: latest }
    if (latest.sessionId !== id) {
      sessionStates.value = { ...sessionStates.value, [latest.sessionId]: latest }
    }
  }

  watch(
    normalizedId,
    (id) => {
      if (!hasNativeDesktopAutomation()) return
      void nativeEmbeddedBrowser.focusSession(id).then((latest) => {
        sessionStates.value = { ...sessionStates.value, [id]: latest, [latest.sessionId]: latest }
      }).catch(() => undefined)
    },
    { immediate: true },
  )

  async function applyUpdate(promise: Promise<NativeBrowserSessionState>): Promise<NativeBrowserSessionState> {
    const id = normalizedId.value
    const updated = await promise
    sessionStates.value = {
      ...sessionStates.value,
      [id]: updated,
      [updated.sessionId]: updated,
    }
    return updated
  }

  return {
    state,
    refresh,
    openPane: (url?: string) => applyUpdate(nativeEmbeddedBrowser.open(normalizedId.value, url)),
    closePane: () => applyUpdate(nativeEmbeddedBrowser.closePane(normalizedId.value)),
    setBounds: (bounds: NativeBrowserBounds) => applyUpdate(nativeEmbeddedBrowser.setBounds(normalizedId.value, bounds)),
    navigate: (url: string) => applyUpdate(nativeEmbeddedBrowser.navigate(normalizedId.value, url)),
    goBack: () => applyUpdate(nativeEmbeddedBrowser.goBack(normalizedId.value)),
    goForward: () => applyUpdate(nativeEmbeddedBrowser.goForward(normalizedId.value)),
    reload: () => applyUpdate(nativeEmbeddedBrowser.reload(normalizedId.value)),
    newTab: (url?: string) => applyUpdate(nativeEmbeddedBrowser.newTab(normalizedId.value, url)),
    selectTab: (tabId: string) => applyUpdate(nativeEmbeddedBrowser.selectTab(normalizedId.value, tabId)),
    closeTab: (tabId: string) => applyUpdate(nativeEmbeddedBrowser.closeTab(normalizedId.value, tabId)),
  }
}
