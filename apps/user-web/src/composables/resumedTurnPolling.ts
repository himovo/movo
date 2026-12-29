import { fetchChatMessageEvents } from './useChatStream'
import { recoverDesktopTurn } from '../platform/nativeAutomationBridge'
import { isExecutionEventV3 } from '../features/execution-v3/domain/protocol'
import { applyAssistantContentEvent } from '../features/execution-v3/domain/assistantContent'
import type { ChatRuntimePane, RuntimeMessage } from './useChatRuntimeStore'
import type { ExecutionStoreV3 } from '../features/execution-v3/stores/executionStore'

export function ownsRestoredTurn(pane: ChatRuntimePane, controller: AbortController, id: string, assistant: RuntimeMessage) {
  return pane.abortController === controller && !controller.signal.aborted && !pane.accessLost &&
    pane.sessionId === id && pane.activeAssistantMessageId === assistant._id
}

/** Polling observes an existing turn. Neither transport loss nor a stale poll can end it. */
export async function followRestoredTurn(
  pane: ChatRuntimePane, controller: AbortController, sessionId: string, messageId: string,
  assistant: RuntimeMessage, store: ExecutionStoreV3, authToken: string,
) {
  store.resumeLive()
  let cursor = Math.max(0, ...store.state.rawEvents.map(event => Number(event.stream_seq_end || event.stream_seq || 0)))
  const current = () => ownsRestoredTurn(pane, controller, sessionId, assistant)
  let failures = 0
  let probeAfter = Date.now() + 30_000
  while (current()) {
    try {
      const recovered = await fetchChatMessageEvents(messageId, cursor, { authToken, signal: controller.signal })
      if (!current()) return
      failures = 0
      assistant._connectionLostAt = undefined
      for (const event of recovered.events) {
        if (!isExecutionEventV3(event)) continue
        store.applyEvent(event)
        applyAssistantContentEvent(assistant, event)
      }
      if (!recovered.live && recovered.status !== 'live') return
      if (cursor !== recovered.next_cursor) probeAfter = Date.now() + 30_000
      cursor = recovered.next_cursor
      if (pane.resumedRun?.stopDesktop && !pane.stopping && Date.now() >= probeAfter) {
        probeAfter = Date.now() + 30_000
        await recoverDesktopTurn(!pane.codeProject, sessionId, messageId, false).catch(() => false)
      }
    } catch {
      if (!current()) return
      assistant._connectionLostAt ??= Date.now()
      failures = Math.min(failures + 1, 4)
    }
    await new Promise(resolve => setTimeout(resolve, 2000 * 2 ** failures))
  }
}
