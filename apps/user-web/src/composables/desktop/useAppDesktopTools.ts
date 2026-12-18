import { computed, ref, watch, type Ref } from 'vue'
import {
  capabilities,
  hasNativeDesktopAutomation,
  nativeEmbeddedBrowser,
} from '../../platform'
import type { AppView } from '../useAppNavigation'
import type { useDshCodeRuntime } from '../code/useDshCodeRuntime'
import { useDesktopWorkspaceSummary } from './useDesktopWorkspaceSummary'
import { useDesktopToolTabs } from './useDesktopToolTabs'
import { useDesktopCodePanel } from './useDesktopCodePanel'
import type { DesktopToolLauncherKind } from '../../components/desktop/desktopToolTabs'

type Options = {
  codeRuntime: ReturnType<typeof useDshCodeRuntime>
  activeChatKey: Ref<string>
  currentView: Ref<AppView>
  currentSessionId: Ref<string | null>
  locale: Ref<string>
  canUseBrowser: Ref<boolean>
  canUseCode: Ref<boolean>
  historyFolder?: () => import('../../platform/types').DshWorkspace | undefined
}

/** Coordinates desktop Code inspection and tool tabs for the active chat pane. */
export function useAppDesktopTools(options: Options) {
  const { codeRuntime, activeChatKey, currentView, currentSessionId, locale, canUseBrowser } = options
  watch(currentSessionId, sessionId => {
    if (!sessionId) return
    if (hasNativeDesktopAutomation()) {
      void nativeEmbeddedBrowser.focusSession(sessionId).catch(() => {})
    }
  }, { immediate: true })
  const desktopBrowserRequest = ref(0)
  const activeCodeState = computed(() => codeRuntime.stateFor(activeChatKey.value))
  const {
    reviewPath: desktopCodeReviewPath, reviewChanges: desktopCodeReviewChanges,
    filePath: desktopCodeFilePath, summary: desktopWorkspaceSummary,
    refresh: refreshDesktopWorkspaceSummary, ready: summaryReady,
  } = useDesktopWorkspaceSummary({
    codeInspector: capabilities.codeInspector,
    sessionId: () => activeCodeState.value.session?.kernel_session_id,
    eventCount: () => activeCodeState.value.events.length,
    latestEvent: () => activeCodeState.value.events.at(-1),
  })

  const localHistory = computed(() => {
    const state = activeCodeState.value
    if (!state.historyId || state.historyId !== currentSessionId.value || state.session) return
    const folder = options.historyFolder?.()
    if (folder?.status === 'ok' && folder.path) return folder
  })

  const desktopAvailableTools = computed<DesktopToolLauncherKind[]>(() => {
    const tools: DesktopToolLauncherKind[] = []
    if (capabilities.embeddedBrowser && canUseBrowser.value && activeChatKey.value) tools.push('browser')
    if (options.canUseCode.value && (activeCodeState.value.session || localHistory.value) && capabilities.codeInspector) {
      const historyGit = localHistory.value && (localHistory.value.git_branch ||
        activeCodeState.value.sourceRef.startsWith('refs/heads/') || activeCodeState.value.worktree)
      if (historyGit || desktopWorkspaceSummary.value?.git_available === true) tools.push('changes')
      if (capabilities.workspaceFiles) tools.push('files')
      if (capabilities.projectTerminal) tools.push('terminal')
    }
    return tools
  })

  const {
    tabs: desktopToolTabs,
    active: desktopActiveTool,
    activeKind: desktopActiveToolKind,
    tabsFor: desktopToolTabsFor,
    activeFor: desktopActiveToolFor,
    open: openDesktopTool,
    reveal: revealDesktopTool,
    openFile: openDesktopFileTab,
    openReview,
    openDiff: openDesktopDiffTab,
    openSide: openSideTab, openPreview: openDesktopPreviewTab,
    select: selectDesktopTool,
    close: closeDesktopTool,
    hide: hideDesktopTools,
  } = useDesktopToolTabs({
    getScopeKey: () => activeChatKey.value,
    getLocale: () => locale.value === 'en' ? 'en' : 'zh',
    isAvailable: kind => currentView.value === 'chat' && (kind === 'browser' || !!activeCodeState.value.session)
      && desktopAvailableTools.value.includes(kind),
    onActivate: tab => {
      if (tab.kind === 'browser') {
        desktopBrowserRequest.value += 1
        const sessionId = currentSessionId.value || activeChatKey.value
        if (sessionId && hasNativeDesktopAutomation()) {
          void nativeEmbeddedBrowser.open(sessionId).catch(() => {})
        }
      }
    },
  })

  const {
    toggle: toggleDesktopCodePanel,
    reviewChanges: reviewLiveChanges,
    openFile: openCodeFile,
  } = useDesktopCodePanel({
    activeKind: () => desktopActiveToolKind.value,
    hasSession: () => Boolean(activeCodeState.value.session),
    reviewPath: desktopCodeReviewPath,
    reviewChanges: desktopCodeReviewChanges,
    filePath: desktopCodeFilePath,
    hide: hideDesktopTools,
    reveal: revealDesktopTool,
    openFile: openDesktopFileTab,
    openDiff: openDesktopDiffTab,
  })

  const reviewCodeChanges: typeof openReview = (changes, path) => {
    const current = activeCodeState.value
    if (!options.canUseCode.value || !capabilities.codeInspector || !(current.session || current.historyId)) return
    if (current.session && desktopWorkspaceSummary.value?.git_available) return reviewLiveChanges(changes, path)
    openReview(changes, path)
  }

  watch([activeChatKey, canUseBrowser], () => {
    if ((!capabilities.embeddedBrowser || !canUseBrowser.value) && desktopToolTabsFor(activeChatKey.value).some(tab => tab.kind === 'browser')) {
      closeDesktopTool('browser')
    }
  }, { immediate: true })

  async function launchDesktopTool(kind: DesktopToolLauncherKind) {
    if (!desktopAvailableTools.value.includes(kind) || currentView.value !== 'chat') return
    const folder = localHistory.value
    if (kind !== 'browser' && folder) {
      const key = activeChatKey.value
      const state = activeCodeState.value
      const id = state.historyId
      if (!id || state.restoring || state.busy || state.preparation) return
      const session = await codeRuntime.attach(key, id, undefined, true)
      if (kind === 'changes' && session) await summaryReady()
      if (activeChatKey.value !== key || currentSessionId.value !== id || activeCodeState.value !== state ||
          options.historyFolder?.()?.workspace_id !== folder.workspace_id || !options.canUseCode.value) return
      if (!session || session.conversation_id !== id || session.source_workspace_id !== folder.workspace_id ||
          state.session?.kernel_session_id !== session.kernel_session_id || !desktopAvailableTools.value.includes(kind)) {
        throw new Error('Project tool unavailable')
      }
    }
    openDesktopTool(kind)
  }

  function requestDesktopBrowser() {
    openDesktopTool('browser')
  }

  return {
    desktopBrowserRequest, activeCodeState,
    desktopCodeReviewPath, desktopCodeReviewChanges, desktopCodeFilePath,
    desktopWorkspaceSummary, refreshDesktopWorkspaceSummary,
    desktopAvailableTools, desktopToolTabs, desktopActiveTool,
    desktopActiveToolKind, desktopToolTabsFor, desktopActiveToolFor,
    launchDesktopTool, openDesktopTool, revealDesktopTool, openDesktopFileTab, openDesktopDiffTab, openDesktopPreviewTab, openSideTab,
    selectDesktopTool, closeDesktopTool, hideDesktopTools,
    toggleDesktopCodePanel, reviewCodeChanges, openCodeFile, requestDesktopBrowser,
  }
}
