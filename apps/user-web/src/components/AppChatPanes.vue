<script setup lang="ts">
import type { AgentPolicySnapshot } from '../api/auth'
import type { ChatRuntimePane } from '../composables/useChatRuntimeStore'
import type { CodePaneState } from '../composables/code/useDshCodeRuntime'
import type { NativeSessionPaneState } from '../composables/desktop-native/useDshNativeSessionRuntime'
import type { DshTaskChangeSet, DshWorkspace } from '../platform/types'
import type { DesktopToolLauncherKind, DesktopToolTab } from './desktop/desktopToolTabs'
import type { AppChatPaneActions } from './chat/appChatPaneActions'
import AppChatPane from './AppChatPane.vue'
import { isServerRunUnattached } from '../composables/desktop-native/paneRunAttachment'

import { computed, ref, watch } from 'vue'
import DesktopToolTabBar from './desktop/DesktopToolTabBar.vue'
import { useDesktopToolPanelSize } from '../composables/desktop/useDesktopToolPanelSize'
import { useLocale } from '../composables/i18n'
import { sessionInspector } from '../locales/sessionInspector'

const props = defineProps<{
  panes: ChatRuntimePane[]
  serverRunningSessionIds: ReadonlySet<string>
  activeKey: string
  codeStateFor: (key: string) => CodePaneState
  nativeStateFor: (key: string) => NativeSessionPaneState
  userId?: string
  mainId: string
  authToken: string
  projectWorkspaces: readonly DshWorkspace[]
  projectWorkspacesLoading: boolean
  desktopBrowserRequest: number
  desktopToolTabsFor: (key: string) => DesktopToolTab[]
  desktopActiveToolFor: (key: string) => string | null
  desktopAvailableTools: DesktopToolLauncherKind[]
  desktopCodeReviewPath: string
  desktopCodeReviewChanges: DshTaskChangeSet | null
  desktopCodeFilePath: string
  agentPolicy?: AgentPolicySnapshot
  actions: AppChatPaneActions
}>()

const { locale } = useLocale()
const language = computed(() => locale.value === 'en' ? 'en' : 'zh')
const copy = computed(() => sessionInspector[language.value])
const panel = useDesktopToolPanelSize()
const tabs = computed(() => props.desktopToolTabsFor(props.activeKey))
const selected = computed(() => props.desktopActiveToolFor(props.activeKey))
const sideId = computed(() => {
  const parent = props.panes.find(p => p.key === props.activeKey)
  if (!parent?.sessionId || parent.shared || parent.executionLocation !== 'server') return
  return tabs.value.find(tab => tab.id === selected.value && tab.kind === 'side')?.resource?.sideId
})
const side = computed(() => sideId.value && props.panes.find(p => p.sessionId === sideId.value))
const failed = ref(false)
const retry = ref(0)
watch([sideId, retry, () => props.activeKey, () => props.userId, () => props.mainId], async (_, __, invalidate) => {
  const id = sideId.value
  failed.value = false
  if (!id || !props.userId) return
  let current = true
  invalidate(() => { current = false })
  try {
    await props.actions.loadSide(id)
  } catch {
    if (current) failed.value = true
  }
}, { immediate: true })
</script>

<template>
  <div class="pane-layout">
  <div
    v-for="pane in panes"
    v-show="pane.key === activeKey || pane === side"
    :key="pane.key"
    class="pane-column"
    :class="{ branch: pane === side }"
  >
    <template v-if="pane === side">
      <button class="resize-branch" :aria-label="copy.resize" @pointerdown="panel.beginDrag" @keydown="panel.adjustByKeyboard" />
      <DesktopToolTabBar :tabs="tabs" :active="selected" :available="desktopAvailableTools" :locale="language"
        @select="actions.selectDesktopTool" @close="actions.closeDesktopTool" @open="actions.openDesktopTool"
        @close-panel="actions.closeCodePanel" />
    </template>
    <div class="min-h-0 flex-1 relative">
    <AppChatPane
      :pane="pane"
      :server-run-unattached="isServerRunUnattached({
        sessionId: pane.sessionId,
        serverRunningSessionIds,
        running: pane.running,
        hasForeignRun: Boolean(pane.foreignRun),
        hasAttachedDesktopSession: Boolean(codeStateFor(pane.key).session || nativeStateFor(pane.key).session),
      })"
      :code-state="codeStateFor(pane.key)"
      :native-state="nativeStateFor(pane.key)"
      :active="pane.key === activeKey || pane === side"
      :side-branch="pane === side"
      :user-id="userId"
      :main-id="mainId"
      :auth-token="authToken"
      :project-workspaces="projectWorkspaces"
      :project-workspaces-loading="projectWorkspacesLoading"
      :desktop-browser-request="pane === side ? 0 : desktopBrowserRequest"
      :desktop-tool-tabs="desktopToolTabsFor(pane.key)"
      :desktop-active-tool="desktopActiveToolFor(pane.key)"
      :desktop-available-tools="desktopAvailableTools"
      :desktop-code-review-path="desktopCodeReviewPath"
      :desktop-code-review-changes="desktopCodeReviewChanges"
      :desktop-code-file-path="desktopCodeFilePath"
      :agent-policy="agentPolicy"
      @send="(payload) => actions.send(pane.key, payload)"
      @stop="actions.stop(pane.key)"
      @refresh-session="actions.refreshSession(pane.sessionId || '')"
      @open-skills="actions.openSkills()"
      @open-tools="actions.openTools()"
      @open-knowledge="actions.openKnowledge()"
      @schedule-message="actions.scheduleMessage($event)"
      @approval-decided="actions.approvalDecided()"
      @choose-code-workspace="actions.chooseCodeWorkspace(pane.key)"
      @select-code-workspace="actions.selectCodeWorkspace(pane.key, $event)"
      @clear-code-workspace="actions.clearCodeWorkspace(pane.key)"
      @code-worktree="actions.codeWorktree(pane.key, $event)"
      @start-local-code-task="actions.startLocalCodeTask(pane.key)"
      @code-source-ref="actions.codeSourceRef(pane.key, $event)"
      @code-permission-mode="actions.codePermissionMode(pane.key, $event)"
      @code-branch-updated="actions.codeBranchUpdated(pane.key, $event)"
      @code-approval="(approvalId, decision, scope) => actions.codeApproval(pane.key, approvalId, decision, scope)"
      @close-code-panel="actions.closeCodePanel()"
      @select-desktop-tool="actions.selectDesktopTool($event)"
      @close-desktop-tool="actions.closeDesktopTool($event)"
      @open-desktop-tool="actions.openDesktopTool($event)"
      @open-desktop-file-tab="actions.openDesktopFileTab($event)"
      @open-desktop-diff-tab="(path, changes) => actions.openDesktopDiffTab(path, changes)"
      @open-side-tab="actions.openSideTab($event)"
      @open-desktop-preview-tab="actions.openDesktopPreviewTab($event, pane.sessionId || undefined)"
      @code-workspace-change="actions.codeWorkspaceChange($event)"
      @review-code-changes="(changes, path) => actions.reviewCodeChanges(changes, path)"
      @open-code-file="actions.openCodeFile($event)"
    />
    </div>
  </div>
  <aside v-if="sideId && !side" class="pane-column branch">
    <DesktopToolTabBar :tabs="tabs" :active="selected" :available="desktopAvailableTools" :locale="language"
      @select="actions.selectDesktopTool" @close="actions.closeDesktopTool" @open="actions.openDesktopTool"
      @close-panel="actions.closeCodePanel" />
    <div role="status" class="p-5 text-sm text-slate-500">
      {{ failed ? copy.error : copy.loading }}
      <button v-if="failed" class="text-blue-600" @click="retry++">{{ copy.retry }}</button>
    </div>
  </aside>
  </div>
</template>

<style scoped>
.pane-layout { position:relative; display:flex; height:100%; container-type:inline-size }
.pane-column { display:flex; flex-direction:column; min-width:0; flex:1; height:100% }
.branch { position:relative; order:1; flex:none; width:min(v-bind('panel.width.value'), max(48%, calc(100% - 480px))); border-left:1px solid #e2e8f0; background:white }
.resize-branch { position:absolute; inset:0 auto 0 -4px; width:8px; z-index:10; cursor:col-resize }
.resize-branch:hover { background:#93c5fd80 }
:global(html.theme-dark .pane-layout .branch) { background:#111827; border-color:#334155 }
@container (max-width: 900px) {
  .branch { position:absolute; inset:0; width:100%; z-index:20 }
  .resize-branch { display:none }
}
</style>
