<script lang="ts">
// Reuse the resolved component when opening another project or conversation.
let loadedWindow: typeof import('./ChatWindow.vue')['default'] | undefined
async function loadChatWindow() {
  return loadedWindow ??= (await import('./ChatWindow.vue')).default
}
</script>

<script setup lang="ts">
import { computed, defineAsyncComponent, h, shallowRef } from 'vue'
import ChatWindowLoadError from './ChatWindowLoadError.vue'
import type { ChatRuntimePane } from '../composables/useChatRuntimeStore'
import type { CodePaneState } from '../composables/code/useDshCodeRuntime'
import type { NativeSessionPaneState } from '../composables/desktop-native/useDshNativeSessionRuntime'
import type { AgentPolicySnapshot } from '../api/auth'
import type { DshTaskChangeSet, DshWorkspace } from '../platform/types'
import type { DesktopToolLauncherKind, DesktopToolTab } from './desktop/desktopToolTabs'
import { usePendingDesktopTurn } from '../composables/code/usePendingDesktopTurn'
import { capabilities } from '../platform'

defineOptions({ inheritAttrs: false })

const createChatWindow = () => defineAsyncComponent({
  loader: loadChatWindow,
  errorComponent: () => h(ChatWindowLoadError, {
    onRetry: () => { ChatWindow.value = createChatWindow() },
  }),
  onError(_error, retry, fail, attempts) {
    if (attempts < 2) window.setTimeout(retry, 750)
    else {
      console.error('[chat] component load failed', _error)
      fail()
    }
  },
})

const ChatWindow = shallowRef(createChatWindow())

const props = defineProps<{
  pane: ChatRuntimePane
  serverRunUnattached: boolean
  codeState: CodePaneState
  nativeState: NativeSessionPaneState
  active: boolean
  userId?: string
  mainId?: string
  authToken: string
  projectWorkspaces: readonly DshWorkspace[]
  projectWorkspacesLoading: boolean
  desktopBrowserRequest: number
  desktopToolTabs: DesktopToolTab[]
  desktopActiveTool: string | null
  desktopAvailableTools: DesktopToolLauncherKind[]
  desktopCodeReviewPath: string
  desktopCodeReviewChanges: DshTaskChangeSet | null
  desktopCodeFilePath: string
  agentPolicy?: AgentPolicySnapshot
}>()

const { messages, running } = usePendingDesktopTurn(() => props.pane, () => props.codeState.preparingText)
const projectFolder = computed(() => props.projectWorkspaces.find(
  workspace => workspace.workspace_id === props.pane.codeProject?.workspace_id,
))
const localFolderUnavailable = computed(() => Boolean(
  capabilities.localWorkspacePicker && props.pane.codeProject?.workspace_id && projectFolder.value?.status !== 'ok',
))
const historyReadOnly = computed(() => {
  const { pane, codeState, nativeState } = props
  if (pane.executionLocation === 'server') return false
  if (pane.executionLocation !== 'desktop' || !pane.sessionId) return true
  const state = pane.codeProject ? codeState : nativeState
  const ready = state.historyId === pane.sessionId || state.session?.conversation_id === pane.sessionId
  return !ready || localFolderUnavailable.value
})
</script>

<template>
  <ChatWindow
    v-bind="$attrs"
    :initial-messages="messages"
    :session-id="pane.sessionId || undefined"
    :model-instance-id="pane.modelInstanceId || undefined"
    :active="active"
    :shared="pane.shared"
    :side-fork-allowed="pane.sideForkAllowed"
    :user-id="userId"
    :main-id="mainId"
    :auth-token="authToken"
    :running="running"
    :server-run-unattached="serverRunUnattached"
    :foreign-run="pane.foreignRun"
    :foreign-run-finished="pane.foreignRunFinished"
    :refreshing-session="pane.refreshingSession"
    :busy-notice="pane.busyNotice"
    :quota-notice="pane.quotaNotice"
    :stopping="pane.stopping || codeState.stopping || nativeState.stopping"
    :code-workspace="codeState.workspace ?? (codeState.historyId ? projectFolder ?? null : null)"
    :code-workspaces="projectWorkspaces"
    :code-workspaces-loading="projectWorkspacesLoading"
    :code-session="codeState.session"
    :native-session="nativeState.session"
    :code-events="codeState.session ? codeState.events : nativeState.events"
    :code-approvals="codeState.session ? codeState.approvals : nativeState.approvals"
    :code-approval-busy="codeState.session ? codeState.approvalBusy : nativeState.approvalBusy"
    :code-error="codeState.error || nativeState.error"
    :code-workspace-busy="codeState.busy || nativeState.busy || codeState.restoring || nativeState.restoring"
    :code-worktree="codeState.worktree"
    :code-source-ref="codeState.sourceRef"
    :code-permission-mode="(codeState.workspace || codeState.session) ? codeState.permissionMode : nativeState.permissionMode"
    :checking-history="codeState.checkingHistory || nativeState.checkingHistory || (Boolean(pane.codeProject) && projectWorkspacesLoading && !projectFolder)"
    :code-history-read-only="historyReadOnly"
    :code-history-restoring="codeState.restoring || nativeState.restoring || (!pane.running && (codeState.preparingText !== undefined || codeState.busy || nativeState.busy))"
    :preparing-text="codeState.preparingText"
    :code-history-location="pane.executionLocation === 'server' ? undefined : pane.executionLocation"
    :code-history-project="pane.codeProject"
    :code-history-local-folder-unavailable="localFolderUnavailable"
    :desktop-browser-request="desktopBrowserRequest"
    :browser-session-id="pane.sessionId || pane.key"
    :desktop-tool-tabs="desktopToolTabs"
    :desktop-active-tool="desktopActiveTool"
    :desktop-available-tools="active ? desktopAvailableTools : []"
    :desktop-code-review-path="active ? desktopCodeReviewPath : ''"
    :desktop-code-review-changes="active ? desktopCodeReviewChanges : null"
    :desktop-code-file-path="active ? desktopCodeFilePath : ''"
    :agent-policy="agentPolicy"
  />
</template>
