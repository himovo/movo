import { cancelChat, requestChatCancellation, type ChatStreamHandle } from './useChatStream'

interface CancellationMessage {
  _id?: string
  role: string
  _backendSid?: string
}

export interface ResumedRun {
  conversationId: string
  messageId: string
  stopDesktop?: () => Promise<boolean | null>
  requiresDesktop?: boolean
}

export interface StoppableChatPane {
  resumedRun?: ResumedRun | null
  sessionId: string | null
  messages: CancellationMessage[]
  stopping: boolean
  operationId: number
  activeStream: ChatStreamHandle | null
  abortController: AbortController | null
  authResumeController: AbortController | null
  activeAssistantMessageId: string | null
  activeAuthToken: string | null
}

function releaseStoppedPane(
  pane: StoppableChatPane,
  setRunning: (running: boolean) => void,
  invalidateOperation = false,
) {
  if (invalidateOperation) pane.operationId += 1
  pane.activeStream?.abort()
  pane.abortController?.abort()
  pane.resumedRun = null
  pane.activeStream = null
  pane.abortController = null
  pane.activeAssistantMessageId = null
  pane.activeAuthToken = null
  pane.stopping = false
  setRunning(false)
}

export async function stopChatGeneration(
  pane: StoppableChatPane,
  setRunning: (running: boolean) => void,
): Promise<boolean> {
  if (pane.stopping) return false
  pane.authResumeController?.abort()
  pane.authResumeController = null
  pane.stopping = true
  const handle = pane.activeStream
  const operation = pane.operationId
  const resumed = pane.resumedRun
  if (!handle && resumed) {
    const local = resumed.stopDesktop ? await resumed.stopDesktop().catch(() => false) : null
    if (pane.operationId !== operation || pane.resumedRun !== resumed) return false
    const outcome = local === null
      ? await requestChatCancellation(resumed.conversationId, pane.activeAuthToken, resumed.messageId)
      : local ? 'stopped' : 'pending'
    if (pane.operationId !== operation || pane.resumedRun !== resumed) return false
    if (outcome !== 'stopped') {
      resumed.requiresDesktop = outcome === 'bound_device'
      pane.stopping = false
      return false
    }
    releaseStoppedPane(pane, setRunning, true)
    return true
  }
  if (!handle) {
    // Billing and attachment preflight have not created a server turn yet.
    releaseStoppedPane(pane, setRunning, true)
    return true
  }

  await handle.ready
  if (pane.operationId !== operation || pane.activeStream !== handle) return false
  const activeAssistant =
    (pane.activeAssistantMessageId
      ? pane.messages.find((message) => message._id === pane.activeAssistantMessageId)
      : null) || [...pane.messages].reverse().find((message) => message.role === 'assistant')
  const conversationId = handle.sessionId || activeAssistant?._backendSid || pane.sessionId || ''
  if (!conversationId) {
    handle.abort()
    await handle.done.catch(() => undefined)
    if (pane.operationId !== operation || pane.activeStream !== handle) return false
    releaseStoppedPane(pane, setRunning, true)
    return true
  }

  const cancelled = await cancelChat(conversationId, pane.activeAuthToken, handle.messageId)
  if (pane.operationId !== operation || pane.activeStream !== handle) return false
  if (!cancelled) {
    pane.stopping = false
    return false
  }

  await Promise.race([
    handle.done.catch(() => undefined),
    new Promise<void>((resolve) => setTimeout(resolve, 2000)),
  ])
  if (pane.operationId !== operation || pane.activeStream !== handle) return true
  releaseStoppedPane(pane, setRunning)
  return true
}
