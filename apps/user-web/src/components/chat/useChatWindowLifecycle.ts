import { nextTick, onBeforeUnmount, onMounted, onUpdated, watch, type ComputedRef, type Ref } from 'vue'
import { normalizeAssistantContent } from '../../utils/assistantMarkdown'
import type { ChatMessage } from './chatMessage'
import type { Locale } from '../../locales/messages'

interface Options {
  messages: ComputedRef<ChatMessage[]>
  displayMessages: ComputedRef<ChatMessage[]>
  locale: Ref<Locale>
  isNewSessionView: Ref<boolean>
  userId: () => string | undefined
  mainId: () => string | undefined
  authToken: () => string | undefined
  sessionId: () => string | undefined
  initialMessages: () => ChatMessage[] | undefined
  isLoading: Ref<boolean>
  stickyState: Ref<string>
  stickyNeedsInitialAlign: Ref<boolean>
  handleScroll: () => void
  recomputeStickyTurnMinHeight: () => void
  loadChatModels: () => unknown
  loadPromptGuideShortcuts: () => Promise<unknown>
  handleShortcutPreferencesUpdated: () => void
  startLayoutObserver: () => void
  stopLayoutObserver: () => void
  cancelPromptGuideClose: () => void
  stickyLog: (...args: any[]) => void
  alignStickyAnchorWithRetry: (attempts: number) => Promise<unknown>
  resetBrowserWorkspace: () => void
  resetMessageRefs: () => void
  activateStickyForLatestRunningTurn: () => void
  active: () => boolean
  scrollToLatest: () => Promise<void>
}

export function useChatWindowLifecycle(options: Options): void {
  const debugEnabled = typeof window !== 'undefined' && window.location.search.includes('debug=1')

  if (debugEnabled) watch(options.displayMessages, () => {
    console.log('[chat-debug]', {
      messagesCount: options.messages.value.length,
      displayCount: options.displayMessages.value.length,
      lastMessageContent: options.messages.value.at(-1)?.content || '',
      lastDisplayContent: options.displayMessages.value.at(-1)?.content || '',
    })
  }, { deep: true })
  if (debugEnabled) watch(() => [...options.messages.value].reverse().find(m => m.role === 'assistant')?.content || '', content => {
    if (!content) return
    console.log('[chat-debug] assistant-raw', JSON.stringify(content))
    console.log('[chat-debug] assistant-normalized', JSON.stringify(normalizeAssistantContent(content)))
  })

  onMounted(() => {
    options.handleScroll()
    options.recomputeStickyTurnMinHeight()
    window.addEventListener('shortcut-preferences-updated', reloadShortcuts)
    window.addEventListener('resize', options.recomputeStickyTurnMinHeight)
    options.startLayoutObserver()
  })
  let openedSession: string | undefined
  watch(
    [options.sessionId, options.active, () => options.displayMessages.value.length > 0, options.isLoading],
    ([sessionId, active, hasMessages, loading]) => {
      if (!active || sessionId !== openedSession) openedSession = undefined
      if (!active || !sessionId || !hasMessages || loading || openedSession === sessionId) return
      nextTick(() => {
        if (options.active() && options.sessionId() === sessionId && !options.isLoading.value) {
          openedSession = sessionId
          void options.scrollToLatest()
        }
      })
    },
    { immediate: true, flush: 'post' },
  )
  function reloadShortcuts() {
    if (options.isNewSessionView.value) options.handleShortcutPreferencesUpdated()
  }
  watch([options.userId, options.mainId, options.authToken], () => options.loadChatModels(), { immediate: true })
  watch([options.userId, options.mainId, options.authToken, options.isNewSessionView], () => {
    if (options.isNewSessionView.value) void options.loadPromptGuideShortcuts()
  }, { immediate: true })
  onBeforeUnmount(() => {
    options.cancelPromptGuideClose()
    window.removeEventListener('resize', options.recomputeStickyTurnMinHeight)
    window.removeEventListener('shortcut-preferences-updated', reloadShortcuts)
    options.stopLayoutObserver()
  })

  // Coalesce streaming updates into one DOM pass per frame in desktop WebViews.
  let updateScheduled = false
  onUpdated(() => {
    if (updateScheduled) return
    updateScheduled = true
    requestAnimationFrame(() => {
      updateScheduled = false
      options.handleScroll()
      options.recomputeStickyTurnMinHeight()
      nextTick().then(() => {
        if (options.stickyState.value === 'LOCKED' && options.stickyNeedsInitialAlign.value) {
          options.stickyLog('onUpdated triggers alignStickyAnchorWithRetry')
          void options.alignStickyAnchorWithRetry(6)
        }
        if (!debugEnabled) return
        const nodes = Array.from(document.querySelectorAll('.assistant-content')) as HTMLElement[]
        console.log('[chat-debug] assistant-nodes', {
          count: nodes.length,
          texts: nodes.map(n => n.innerText.trim()).filter(Boolean),
          htmls: nodes.map(n => n.innerHTML.trim()).filter(Boolean),
        })
        nodes.forEach((n, idx) => {
          console.log(`[chat-debug] assistant-node-${idx}-text`, JSON.stringify(n.innerText))
          console.log(`[chat-debug] assistant-node-${idx}-html`, JSON.stringify(n.innerHTML))
          console.log(`[chat-debug] assistant-node-${idx}-children`, n.childNodes.length)
        })
      })
    })
  })

  watch(options.sessionId, (nextId, prevId) => {
    if (nextId === prevId) return
    options.resetBrowserWorkspace()
    options.resetMessageRefs()
  })
  // A pending desktop turn can start before the first server event.
  watch([options.isLoading, () => options.messages.value.at(-1)?._id], ([running]) => {
    if (running) options.activateStickyForLatestRunningTurn()
  }, { flush: 'post' })
  // Only row changes invalidate element refs. ResizeObserver handles content changes.
  watch(() => options.initialMessages()?.slice(), nextMessages => {
    if (!nextMessages) return
    options.resetMessageRefs()
    if (options.isLoading.value) options.activateStickyForLatestRunningTurn()
    else if (options.stickyState.value === 'LOCKED') {
      options.stickyNeedsInitialAlign.value = true
      nextTick(() => { void options.alignStickyAnchorWithRetry(6) })
    }
  })
}
