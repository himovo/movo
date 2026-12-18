<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import SidebarSectionButton from './SidebarSectionButton.vue'
import ProjectHistoryHeader from './ProjectHistoryHeader.vue'
import SidebarSessionItem from './sidebar/SidebarSessionItem.vue'
import ConversationGroupHeader from './sidebar/ConversationGroupHeader.vue'
import type { SessionSummary } from '../api/sessions'
import type { ProjectGroup } from '../composables/code/projectHistoryVisibility'
import {
  CONVERSATION_GROUP_COLORS,
  type ConversationGroup,
  type ConversationGroupColor,
  type ResolvedConversationGroup,
} from '../composables/useConversationGroups'
import { t } from '../composables/i18n'
import { useSessionActivityClock } from '../composables/useSessionActivityClock'

const props = defineProps<{
  requireLogin: () => boolean
  loggedIn: boolean
  desktop: boolean
  pinnedSessions: SessionSummary[]
  historyItems: SessionSummary[]
  conversationGroups?: ResolvedConversationGroup[]
  ungroupedHistoryItems?: SessionSummary[]
  sharedSessions: SessionSummary[]
  projectHistoryGroups: ProjectGroup[]
  projectWorkspacesLoading: boolean
  currentSessionId: string | null
  currentView: string
  sessionsLoading: boolean
  sessionsLoadingMore: boolean
  sessionsHasMore: boolean
  sharedSessionsLoading: boolean
  sharedSessionsLoadingMore: boolean
  sharedSessionsHasMore: boolean
  sessionPageSize: number
  trimmedSessionSearchQuery: string
  editingSessionId: string | null
  renamingSessionId: string | null
  deletingSessionId: string | null
  canUseCode: boolean
  supportsLocalCodeProjects: boolean
  localWorkspacePicker: boolean
  isSessionPinned: (id: string) => boolean
  isUnavailableProjectHistory: (id: string) => boolean
  sessionNeedsHumanAssistance: (id: string) => boolean
  sessionScheduledIsRunning: (id: string) => boolean
  sessionIsRunning: (id: string) => boolean
  sessionIsUnread: (id: string) => boolean
  displaySessionTitle: (session: SessionSummary) => string
  compactSessionTitle: (session: SessionSummary) => string
  selectSession: (id: string) => unknown
  toggleSessionPin: (id: string) => unknown
  startEditSessionTitle: (session: SessionSummary) => unknown
  commitSessionTitleEdit: (session: SessionSummary) => unknown
  cancelSessionTitleEdit: () => unknown
  handleDeleteSession: (id: string) => unknown
  loadSessions: (refresh: boolean) => unknown
  loadSharedSessions: (refresh: boolean) => unknown
  projectHistoryExpanded: (workspaceId: string) => boolean
  toggleProjectHistory: (workspaceId: string) => unknown
  createProject: () => unknown
  createProjectSession?: (workspaceId: string) => unknown
  relocateProject?: (workspaceId: string) => Promise<void>
  removeProject?: (workspaceId: string) => Promise<void>
  createConversationGroup?: (name: string, extra?: { color?: ConversationGroupColor; initialSessionId?: string }) => ConversationGroup | null
  renameConversationGroup?: (groupId: string, name: string) => unknown
  setConversationGroupColor?: (groupId: string, color: ConversationGroupColor) => unknown
  deleteConversationGroup?: (groupId: string) => unknown
  assignSessionToGroup?: (sessionId: string, groupId: string | null) => unknown
  sessionGroupId?: (sessionId: string) => string | null
  conversationGroupExpanded?: (groupId: string) => boolean
  toggleConversationGroup?: (groupId: string) => unknown
  createGroupSession?: (groupId: string) => unknown
}>()

const activityNow = useSessionActivityClock()
const pinnedHistoryExpanded = defineModel<boolean>('pinnedExpanded', { required: true })
const normalHistoryExpanded = defineModel<boolean>('normalExpanded', { required: true })
const sharedHistoryExpanded = defineModel<boolean>('sharedExpanded', { required: true })
const editingSessionTitle = defineModel<string>('editingTitle', { required: true })

const projectsExpanded = ref(true)
const archivedExpanded = ref(false)
const otherExpanded = ref(false)

const creatingGroup = ref(false)
const newGroupName = ref('')
const newGroupColorIndex = ref(0)
const newGroupInputRef = ref<HTMLInputElement | null>(null)
const draggingSessionId = ref<string | null>(null)
const dropTargetGroupId = ref<string | null>(null)
const dropTargetUngroup = ref(false)

const resolvedGroups = computed<ResolvedConversationGroup[]>(() => props.conversationGroups || [])
const resolvedUngroupedItems = computed<SessionSummary[]>(() =>
  props.ungroupedHistoryItems ?? props.historyItems.filter(item => !props.isSessionPinned(item.id)),
)
const unpinnedOrdinaryTotal = computed(() =>
  resolvedGroups.value.reduce((sum, grp) => sum + grp.items.length, 0) + resolvedUngroupedItems.value.length,
)
const sharedVisibleItems = computed(() =>
  props.sharedSessions.filter(item => !props.isSessionPinned(item.id)),
)
const sharedUnreadCount = computed(() =>
  props.sharedSessions.filter(session => Boolean(session.shared_unread || props.sessionIsUnread(session.id))).length,
)

const sharedIdSet = computed(() => new Set(props.sharedSessions.map(item => item.id)))
const projectTitleBySessionId = computed(() => {
  const map = new Map<string, string>()
  for (const grp of props.projectHistoryGroups) {
    for (const item of grp.items) {
      map.set(item.id, grp.title)
    }
  }
  return map
})

const archived = computed(() => props.projectHistoryGroups.filter(group => group.location === 'archived'))
const other = computed(() => props.projectHistoryGroups.filter(group => group.location === 'other' && group.items.length))
const local = computed(() => props.projectHistoryGroups.filter(group => !group.location || group.location === 'local'))

watch(() => props.loggedIn, loggedIn => { if (!loggedIn) cancelCreateGroup() })
watch(archived, groups => { if (!groups.length) archivedExpanded.value = false })
watch(other, groups => { if (!groups.length) otherExpanded.value = false })

const projectSections = computed(() => [
  { key: 'projects', label: t('app.projects'), expanded: projectsExpanded.value, groups: local.value },
  ...(projectsExpanded.value && other.value.length && (!props.projectWorkspacesLoading || local.value.length || otherExpanded.value)
    ? [{ key: 'other', label: t('code.history.tab_other'), expanded: otherExpanded.value, groups: other.value }] : []),
  ...(projectsExpanded.value && archived.value.length
    ? [{ key: 'archived', label: t('projectDialog.archivedTab'), expanded: archivedExpanded.value, groups: archived.value }] : []),
])

function toggleProjectSection(key: string) {
  if (key === 'projects') projectsExpanded.value = !projectsExpanded.value
  else if (key === 'other') otherExpanded.value = !otherExpanded.value
  else archivedExpanded.value = !archivedExpanded.value
}

function isGroupOpen(groupId: string): boolean {
  return props.conversationGroupExpanded ? props.conversationGroupExpanded(groupId) : true
}

function currentNewGroupColor(): ConversationGroupColor {
  return CONVERSATION_GROUP_COLORS[newGroupColorIndex.value % CONVERSATION_GROUP_COLORS.length]
}

function cycleNewGroupColor() {
  newGroupColorIndex.value = (newGroupColorIndex.value + 1) % CONVERSATION_GROUP_COLORS.length
}

async function openCreateGroupBar() {
  if (!props.createConversationGroup || !props.requireLogin()) return
  if (!normalHistoryExpanded.value) normalHistoryExpanded.value = true
  creatingGroup.value = true
  newGroupName.value = ''
  newGroupColorIndex.value = resolvedGroups.value.length % CONVERSATION_GROUP_COLORS.length
  await nextTick()
  newGroupInputRef.value?.focus()
}

function submitCreateGroup() {
  const trimmed = newGroupName.value.trim()
  if (!trimmed || !props.createConversationGroup || !props.requireLogin()) {
    creatingGroup.value = false
    return
  }
  props.createConversationGroup(trimmed, { color: currentNewGroupColor() })
  creatingGroup.value = false
  newGroupName.value = ''
}

function cancelCreateGroup() {
  creatingGroup.value = false
  newGroupName.value = ''
}

function handleCreateGroupWithSession(sessionId: string, name: string) {
  if (!props.requireLogin()) return
  props.createConversationGroup?.(name, { initialSessionId: sessionId })
}

function handleAssignGroup(sessionId: string, groupId: string | null) {
  props.assignSessionToGroup?.(sessionId, groupId)
}

function isDraggingGroupedSession(): boolean {
  if (!draggingSessionId.value || !props.sessionGroupId) return false
  return Boolean(props.sessionGroupId(draggingSessionId.value))
}

function onSessionDragStart(sessionId: string) {
  draggingSessionId.value = sessionId
}

function onSessionDragEnd() {
  draggingSessionId.value = null
  dropTargetGroupId.value = null
  dropTargetUngroup.value = false
}

function handleDropOnGroup(groupId: string, sessionId: string) {
  props.assignSessionToGroup?.(sessionId, groupId)
  onSessionDragEnd()
}

function handleUngroupDragOver(event: DragEvent) {
  if (!isDraggingGroupedSession()) return
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
  dropTargetUngroup.value = true
}

function handleUngroupDragLeave(event: DragEvent) {
  const current = event.currentTarget as HTMLElement | null
  const related = event.relatedTarget as Node | null
  if (current && related && current.contains(related)) return
  dropTargetUngroup.value = false
}

function handleDropToUngroup(event: DragEvent) {
  event.preventDefault()
  const sid =
    event.dataTransfer?.getData('application/x-movo-session-id') ||
    event.dataTransfer?.getData('text/plain') ||
    draggingSessionId.value ||
    ''
  if (sid.trim()) {
    props.assignSessionToGroup?.(sid.trim(), null)
  }
  onSessionDragEnd()
}

function isSessionOwner(session: SessionSummary): boolean {
  return session.access !== 'shared' && !sharedIdSet.value.has(session.id)
}
</script>

<template>
  <div class="sidebar-history-scroll flex-1 overflow-y-auto px-2.5 pb-3 pt-1 custom-scrollbar history-scrollbar">
    <!-- 1. Pinned Conversations -->
    <section v-if="pinnedSessions.length" class="sidebar-block">
      <SidebarSectionButton
        icon="pin"
        :label="t('app.pinned')"
        :expanded="pinnedHistoryExpanded"
        :count="pinnedSessions.length"
        @toggle="pinnedHistoryExpanded = !pinnedHistoryExpanded"
      />
      <div v-if="pinnedHistoryExpanded" class="sidebar-item-stack">
        <SidebarSessionItem
          v-for="session in pinnedSessions"
          :key="session.id"
          :session="session"
          :active="session.id === currentSessionId && currentView === 'chat'"
          :pinned="true"
          :now="activityNow"
          :display-title="displaySessionTitle(session)"
          :compact-title="compactSessionTitle(session)"
          :editing="editingSessionId === session.id"
          :editing-title="editingSessionTitle"
          :renaming="renamingSessionId === session.id"
          :deleting="deletingSessionId === session.id"
          :unavailable-history="isUnavailableProjectHistory(session.id)"
          :needs-assistance="sessionNeedsHumanAssistance(session.id)"
          :scheduled-running="sessionScheduledIsRunning(session.id)"
          :running="sessionIsRunning(session.id)"
          :unread="Boolean(session.shared_unread || sessionIsUnread(session.id))"
          :shared-tag="sharedIdSet.has(session.id) || session.access === 'shared'"
          :project-tag="projectTitleBySessionId.get(session.id)"
          :can-rename="isSessionOwner(session)"
          :can-delete="isSessionOwner(session)"
          @select="selectSession"
          @toggle-pin="toggleSessionPin"
          @start-rename="startEditSessionTitle"
          @update-editing-title="editingSessionTitle = $event"
          @commit-rename="commitSessionTitleEdit"
          @cancel-rename="cancelSessionTitleEdit"
          @delete-session="handleDeleteSession"
        />
      </div>
    </section>

    <!-- 2. Ordinary Conversations + Custom Groups -->
    <section class="sidebar-block" :class="{ 'has-top-divider': pinnedSessions.length > 0 }">
      <SidebarSectionButton
        icon="chat"
        :label="t('app.conversations')"
        :expanded="normalHistoryExpanded"
        :count="unpinnedOrdinaryTotal"
        @toggle="normalHistoryExpanded = !normalHistoryExpanded"
      >
        <template v-if="createConversationGroup" #actions>
          <button
            type="button"
            class="section-header-action-btn"
            :aria-label="t('app.sidebar.createGroup')"
            :title="t('app.sidebar.createGroup')"
            @click.stop="openCreateGroupBar"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M3 7.5A2 2 0 0 1 5 5.5h4.2a2 2 0 0 1 1.4.58l1.22 1.22a1.5 1.5 0 0 0 1.06.44H19a2 2 0 0 1 2 2v8.26a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7.5Z" />
              <path d="M12 10.5v5M9.5 13h5" />
            </svg>
          </button>
        </template>
      </SidebarSectionButton>

      <div v-if="normalHistoryExpanded" class="sidebar-section-body">
        <!-- Inline New Group Bar -->
        <form v-if="creatingGroup" class="new-group-inline-card" @submit.prevent="submitCreateGroup">
          <button
            type="button"
            class="new-group-color-btn"
            :class="`color-${currentNewGroupColor()}`"
            :title="t('app.sidebar.groupColor')"
            @click="cycleNewGroupColor"
          />
          <input
            ref="newGroupInputRef"
            v-model="newGroupName"
            type="text"
            maxlength="80"
            class="new-group-input"
            :placeholder="t('app.sidebar.groupNamePlaceholder')"
            @keydown.esc.stop.prevent="cancelCreateGroup"
          />
          <button
            type="submit"
            class="new-group-confirm-btn"
            :disabled="!newGroupName.trim()"
            :title="t('app.sidebar.confirm')"
          >
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <path d="m3.5 8.5 3 3 6-6.5" />
            </svg>
          </button>
          <button
            type="button"
            class="new-group-cancel-btn"
            :title="t('app.sidebar.cancel')"
            @click="cancelCreateGroup"
          >
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
              <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
            </svg>
          </button>
        </form>

        <div
          v-if="sessionsLoading"
          class="px-3 py-4 text-xs text-slate-400 animate-pulse text-center"
        >
          {{ t('app.sidebar.loading_history') }}
        </div>

        <template v-else>
          <!-- Custom Conversation Groups -->
          <div v-if="resolvedGroups.length" class="sidebar-groups-stack">
            <div v-for="convGroup in resolvedGroups" :key="convGroup.id" class="conv-group-block">
              <ConversationGroupHeader
                :group="convGroup"
                :expanded="isGroupOpen(convGroup.id)"
                :has-active-child="currentView === 'chat' && convGroup.items.some(item => item.id === currentSessionId)"
                :drop-active="dropTargetGroupId === convGroup.id"
                @toggle="toggleConversationGroup?.(convGroup.id)"
                @create-session="createGroupSession?.($event)"
                @rename="(gid, name) => renameConversationGroup?.(gid, name)"
                @change-color="(gid, color) => setConversationGroupColor?.(gid, color)"
                @remove="deleteConversationGroup?.($event)"
                @drop-session="handleDropOnGroup"
                @drag-over-change="dropTargetGroupId = $event"
              />
              <div v-if="isGroupOpen(convGroup.id)" class="sidebar-tree-children">
                <SidebarSessionItem
                  v-for="session in convGroup.items"
                  :key="session.id"
                  nested
                  :session="session"
                  :active="session.id === currentSessionId && currentView === 'chat'"
                  :pinned="isSessionPinned(session.id)"
                  :now="activityNow"
                  :display-title="displaySessionTitle(session)"
                  :compact-title="compactSessionTitle(session)"
                  :editing="editingSessionId === session.id"
                  :editing-title="editingSessionTitle"
                  :renaming="renamingSessionId === session.id"
                  :deleting="deletingSessionId === session.id"
                  :unavailable-history="isUnavailableProjectHistory(session.id)"
                  :needs-assistance="sessionNeedsHumanAssistance(session.id)"
                  :scheduled-running="sessionScheduledIsRunning(session.id)"
                  :running="sessionIsRunning(session.id)"
                  :unread="sessionIsUnread(session.id)"
                  :can-rename="true"
                  :can-delete="true"
                  :allow-grouping="Boolean(assignSessionToGroup)"
                  :current-group-id="convGroup.id"
                  :groups="resolvedGroups"
                  @select="selectSession"
                  @toggle-pin="toggleSessionPin"
                  @start-rename="startEditSessionTitle"
                  @update-editing-title="editingSessionTitle = $event"
                  @commit-rename="commitSessionTitleEdit"
                  @cancel-rename="cancelSessionTitleEdit"
                  @delete-session="handleDeleteSession"
                  @assign-group="handleAssignGroup"
                  @create-group-with-session="handleCreateGroupWithSession"
                  @drag-start="onSessionDragStart"
                  @drag-end="onSessionDragEnd"
                />
                <button
                  v-if="!convGroup.items.length"
                  type="button"
                  class="sidebar-empty-leaf"
                  @click="createGroupSession?.(convGroup.id)"
                >
                  {{ t('app.sidebar.emptyGroupHint') }}
                </button>
              </div>
            </div>
          </div>

          <!-- Drop target to remove a dragged grouped chat back to Ungrouped -->
          <div
            v-if="isDraggingGroupedSession()"
            class="ungroup-dropzone"
            :class="{ 'is-over': dropTargetUngroup }"
            @dragover="handleUngroupDragOver"
            @dragleave="handleUngroupDragLeave"
            @drop="handleDropToUngroup"
          >
            {{ t('app.sidebar.dropToUngroup') }}
          </div>

          <!-- Ungrouped Ordinary Conversations -->
          <div
            v-if="resolvedGroups.length && resolvedUngroupedItems.length"
            class="ungrouped-sublabel"
          >
            <span>{{ t('app.sidebar.ungroupedChats') }}</span>
          </div>

          <div
            class="sidebar-item-stack"
            @dragover="handleUngroupDragOver"
            @dragleave="handleUngroupDragLeave"
            @drop="handleDropToUngroup"
          >
            <SidebarSessionItem
              v-for="session in resolvedUngroupedItems"
              :key="session.id"
              :session="session"
              :active="session.id === currentSessionId && currentView === 'chat'"
              :pinned="isSessionPinned(session.id)"
              :now="activityNow"
              :display-title="displaySessionTitle(session)"
              :compact-title="compactSessionTitle(session)"
              :editing="editingSessionId === session.id"
              :editing-title="editingSessionTitle"
              :renaming="renamingSessionId === session.id"
              :deleting="deletingSessionId === session.id"
              :unavailable-history="isUnavailableProjectHistory(session.id)"
              :needs-assistance="sessionNeedsHumanAssistance(session.id)"
              :scheduled-running="sessionScheduledIsRunning(session.id)"
              :running="sessionIsRunning(session.id)"
              :unread="sessionIsUnread(session.id)"
              :can-rename="true"
              :can-delete="true"
              :allow-grouping="Boolean(assignSessionToGroup)"
              :current-group-id="null"
              :groups="resolvedGroups"
              @select="selectSession"
              @toggle-pin="toggleSessionPin"
              @start-rename="startEditSessionTitle"
              @update-editing-title="editingSessionTitle = $event"
              @commit-rename="commitSessionTitleEdit"
              @cancel-rename="cancelSessionTitleEdit"
              @delete-session="handleDeleteSession"
              @assign-group="handleAssignGroup"
              @create-group-with-session="handleCreateGroupWithSession"
              @drag-start="onSessionDragStart"
              @drag-end="onSessionDragEnd"
            />
          </div>

          <div
            v-if="!resolvedGroups.length && !resolvedUngroupedItems.length && !creatingGroup"
            class="sidebar-empty-hint"
          >
            {{ t('app.sidebar.emptyConversations') }}
          </div>
        </template>

        <button
          v-if="!trimmedSessionSearchQuery && !sessionsLoading && sessionsHasMore && historyItems.length >= sessionPageSize"
          type="button"
          class="sidebar-load-more-btn"
          :disabled="sessionsLoadingMore"
          @click="loadSessions(false)"
        >
          {{ sessionsLoadingMore ? t('ui.loading') : t('app.sidebar.load_more') }}
        </button>
      </div>
    </section>

    <!-- 3. Shared With Me -->
    <section v-if="sharedSessions.length" class="sidebar-block has-top-divider">
      <SidebarSectionButton
        icon="shared"
        :label="t('session.sharedWithMe.title')"
        :expanded="sharedHistoryExpanded"
        :count="sharedVisibleItems.length"
        :unread="sharedUnreadCount"
        :unread-label="t('session.sharedWithMe.unread')"
        @toggle="sharedHistoryExpanded = !sharedHistoryExpanded"
      />
      <div v-if="sharedHistoryExpanded" class="sidebar-item-stack">
        <SidebarSessionItem
          v-for="session in sharedVisibleItems"
          :key="session.id"
          :session="session"
          :active="session.id === currentSessionId && currentView === 'chat'"
          :pinned="isSessionPinned(session.id)"
          :now="activityNow"
          :display-title="displaySessionTitle(session)"
          :compact-title="compactSessionTitle(session)"
          :editing="false"
          editing-title=""
          :renaming="false"
          :deleting="false"
          :needs-assistance="sessionNeedsHumanAssistance(session.id)"
          :running="sessionIsRunning(session.id)"
          :unread="Boolean(session.shared_unread || sessionIsUnread(session.id))"
          :can-rename="false"
          :can-delete="false"
          @select="selectSession"
          @toggle-pin="toggleSessionPin"
        />
        <button
          v-if="!sharedSessionsLoading && sharedSessionsHasMore && sharedSessions.length >= sessionPageSize"
          type="button"
          class="sidebar-load-more-btn"
          :disabled="sharedSessionsLoadingMore"
          @click="loadSharedSessions(false)"
        >
          {{ sharedSessionsLoadingMore ? t('ui.loading') : t('app.sidebar.load_more') }}
        </button>
      </div>
    </section>

    <slot name="desktop-plugin-shortcuts" />

    <!-- 4. Desktop Projects -->
    <template v-if="desktop">
      <section
        v-for="section in projectSections"
        :key="section.key"
        class="sidebar-block"
        :class="{ 'has-top-divider': section.key === 'projects', 'is-subsection': section.key !== 'projects' }"
        :aria-label="section.label"
      >
        <button
          v-if="section.key !== 'projects'"
          type="button"
          class="project-subsection-toggle"
          :aria-expanded="section.expanded"
          @click="toggleProjectSection(section.key)"
        >
          <svg class="subsection-chevron" :class="{ 'is-expanded': section.expanded }" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
            <path d="m6 4 4 4-4 4" />
          </svg>
          <span>{{ section.label }}</span>
          <span class="subsection-count">{{ section.groups.length }}</span>
        </button>

        <SidebarSectionButton
          v-else
          icon="folder"
          :label="section.label"
          :expanded="section.expanded"
          :count="section.groups.length"
          @toggle="toggleProjectSection(section.key)"
        >
          <template v-if="canUseCode && localWorkspacePicker" #actions>
            <button
              type="button"
              class="section-header-action-btn"
              :aria-label="t('app.createProject')"
              :title="t('app.createProject')"
              @click.stop="createProject"
            >
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" aria-hidden="true">
                <path d="M8 3.25v9.5M3.25 8h9.5" />
              </svg>
            </button>
          </template>
        </SidebarSectionButton>

        <template v-if="section.expanded">
          <p v-if="!canUseCode && section.key === 'projects'" class="px-2.5 py-2.5 text-xs text-slate-400" role="status">
            {{ t('code.history.accessUnavailable') }}
          </p>
          <div
            v-if="projectWorkspacesLoading && !section.groups.length"
            role="status"
            :aria-label="t('code.history.loading')"
            class="mx-2.5 my-2 h-3 w-24 rounded bg-slate-200 motion-safe:animate-pulse dark:bg-slate-700"
          />
          <button
            v-else-if="section.key === 'projects' && canUseCode && localWorkspacePicker && !section.groups.length"
            type="button"
            class="project-empty-add-card"
            @click="createProject"
          >
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true">
              <path d="M8 3.5v9M3.5 8h9" />
            </svg>
            <span>{{ t('projectDialog.emptyProjectsHint') }}</span>
          </button>

          <div class="sidebar-projects-stack">
            <section v-for="group in section.groups" :key="group.workspaceId" class="project-group-block">
              <ProjectHistoryHeader
                :group="group"
                :expanded="projectHistoryExpanded(group.workspaceId)"
                :active="currentView === 'chat' && !projectHistoryExpanded(group.workspaceId) && group.items.some(item => item.id === currentSessionId)"
                :create-session="canUseCode ? createProjectSession : undefined"
                :relocate-project="canUseCode ? relocateProject : undefined"
                :remove-project="removeProject"
                @toggle="toggleProjectHistory(group.workspaceId)"
              />

              <div v-if="projectHistoryExpanded(group.workspaceId)" class="sidebar-tree-children">
                <SidebarSessionItem
                  v-for="session in group.items.filter(item => !isSessionPinned(item.id))"
                  :key="session.id"
                  nested
                  :session="session"
                  :active="session.id === currentSessionId && currentView === 'chat'"
                  :pinned="isSessionPinned(session.id)"
                  :now="activityNow"
                  :display-title="displaySessionTitle(session)"
                  :compact-title="compactSessionTitle(session)"
                  :editing="editingSessionId === session.id"
                  :editing-title="editingSessionTitle"
                  :renaming="renamingSessionId === session.id"
                  :deleting="deletingSessionId === session.id"
                  :needs-assistance="sessionNeedsHumanAssistance(session.id)"
                  :scheduled-running="sessionScheduledIsRunning(session.id)"
                  :running="sessionIsRunning(session.id)"
                  :unread="sessionIsUnread(session.id)"
                  :can-rename="true"
                  :can-delete="true"
                  @select="selectSession"
                  @toggle-pin="toggleSessionPin"
                  @start-rename="startEditSessionTitle"
                  @update-editing-title="editingSessionTitle = $event"
                  @commit-rename="commitSessionTitleEdit"
                  @cancel-rename="cancelSessionTitleEdit"
                  @delete-session="handleDeleteSession"
                />

                <button
                  v-if="!group.items.filter(item => !isSessionPinned(item.id)).length && (!group.location || group.location === 'local') && !group.unavailable && canUseCode && createProjectSession"
                  type="button"
                  class="sidebar-empty-leaf"
                  @click="createProjectSession(group.workspaceId)"
                >
                  {{ t('projectDialog.emptySessionsHint') }}
                </button>
              </div>
            </section>
          </div>
        </template>
      </section>
    </template>
  </div>
</template>

<style scoped>
.sidebar-block {
  margin-top: 4px;
}

.sidebar-block.has-top-divider {
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px solid rgba(226, 232, 240, 0.78);
}

.sidebar-block.is-subsection {
  margin-top: 4px;
  padding-left: 4px;
}

.sidebar-section-body,
.sidebar-item-stack,
.sidebar-groups-stack,
.sidebar-projects-stack {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.sidebar-groups-stack {
  margin-bottom: 4px;
}

.conv-group-block,
.project-group-block {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.sidebar-tree-children {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 1.5px;
  margin-left: 14px;
  padding-left: 8px;
  border-left: 1px solid rgba(203, 213, 225, 0.75);
}

.section-header-action-btn {
  display: grid;
  width: 25px;
  height: 25px;
  place-items: center;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #64748b;
  cursor: pointer;
  transition: background-color 0.14s ease, color 0.14s ease;
}

.section-header-action-btn svg {
  width: 14px;
  height: 14px;
}

.section-header-action-btn:hover {
  background: rgba(226, 232, 240, 0.7);
  color: #2563eb;
}

.section-header-action-btn:focus-visible {
  outline: 2px solid #3b82f6;
  outline-offset: 1px;
}

.new-group-inline-card {
  display: flex;
  align-items: center;
  gap: 5px;
  margin: 2px 2px 5px;
  padding: 4px 6px;
  border: 1px solid #93c5fd;
  border-radius: 9px;
  background: #ffffff;
  box-shadow: 0 2px 6px rgba(37, 99, 235, 0.08);
}

.new-group-color-btn {
  width: 12px;
  height: 12px;
  flex: none;
  padding: 0;
  border: 0;
  border-radius: 999px;
  cursor: pointer;
  transition: transform 0.12s ease;
}

.new-group-color-btn:hover {
  transform: scale(1.18);
}

.color-blue { background: #3b82f6; }
.color-violet { background: #8b5cf6; }
.color-emerald { background: #10b981; }
.color-amber { background: #f59e0b; }
.color-rose { background: #f43f5e; }
.color-slate { background: #64748b; }

.new-group-input {
  min-width: 0;
  flex: 1;
  height: 24px;
  padding: 0 4px;
  border: 0;
  background: transparent;
  color: #0f172a;
  font-size: 12.5px;
  outline: none;
}

.new-group-input::placeholder {
  color: #94a3b8;
}

.new-group-confirm-btn,
.new-group-cancel-btn {
  display: grid;
  width: 22px;
  height: 22px;
  flex: none;
  place-items: center;
  border: 0;
  border-radius: 6px;
  cursor: pointer;
  transition: background-color 0.12s ease, color 0.12s ease;
}

.new-group-confirm-btn {
  background: #2563eb;
  color: #ffffff;
}

.new-group-confirm-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.new-group-cancel-btn {
  background: transparent;
  color: #64748b;
}

.new-group-cancel-btn:hover {
  background: #f1f5f9;
  color: #0f172a;
}

.new-group-confirm-btn svg,
.new-group-cancel-btn svg {
  width: 12.5px;
  height: 12.5px;
}

.ungrouped-sublabel {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px 2px;
  color: #94a3b8;
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.02em;
}

.ungroup-dropzone {
  margin: 2px 4px 4px;
  padding: 6px 10px;
  border: 1px dashed #93c5fd;
  border-radius: 8px;
  background: rgba(239, 246, 255, 0.7);
  color: #2563eb;
  font-size: 11.5px;
  font-weight: 500;
  text-align: center;
  transition: background-color 0.14s ease, border-color 0.14s ease;
}

.ungroup-dropzone.is-over {
  border-style: solid;
  border-color: #3b82f6;
  background: #dbeafe;
}

.sidebar-empty-leaf {
  display: block;
  width: 100%;
  padding: 5px 8px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: #94a3b8;
  font-size: 11.5px;
  text-align: left;
  cursor: pointer;
  transition: color 0.14s ease, background-color 0.14s ease;
}

.sidebar-empty-leaf:hover {
  background: rgba(226, 232, 240, 0.45);
  color: #2563eb;
}

.sidebar-empty-hint {
  padding: 10px 10px 6px;
  color: #94a3b8;
  font-size: 12px;
  text-align: center;
}

.sidebar-load-more-btn {
  width: 100%;
  margin-top: 2px;
  padding: 5px 10px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: #64748b;
  font-size: 11.5px;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.14s ease, color 0.14s ease;
}

.sidebar-load-more-btn:hover:not(:disabled) {
  background: rgba(226, 232, 240, 0.45);
  color: #1e293b;
}

.sidebar-load-more-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.project-subsection-toggle {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 5px;
  min-height: 27px;
  padding: 3px 8px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: #64748b;
  font-size: 11.5px;
  font-weight: 550;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.14s ease, color 0.14s ease;
}

.project-subsection-toggle:hover {
  background: rgba(226, 232, 240, 0.45);
  color: #334155;
}

.subsection-chevron {
  width: 12px;
  height: 12px;
  flex: none;
  color: #94a3b8;
  transition: transform 0.15s ease;
}

.subsection-chevron.is-expanded {
  transform: rotate(90deg);
}

.subsection-count {
  margin-left: auto;
  padding: 0 5px;
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.15);
  color: #64748b;
  font-size: 10px;
  line-height: 16px;
}

.project-empty-add-card {
  display: flex;
  width: calc(100% - 8px);
  align-items: center;
  justify-content: center;
  gap: 6px;
  margin: 4px 4px 2px;
  padding: 9px 10px;
  border: 1px dashed #cbd5e1;
  border-radius: 9px;
  background: rgba(255, 255, 255, 0.55);
  color: #64748b;
  font-size: 12px;
  cursor: pointer;
  transition: border-color 0.15s ease, color 0.15s ease, background-color 0.15s ease;
}

.project-empty-add-card svg {
  width: 13.5px;
  height: 13.5px;
}

.project-empty-add-card:hover {
  border-color: #93c5fd;
  background: #eff6ff;
  color: #2563eb;
}

:global(html.theme-dark .sidebar-block.has-top-divider) {
  border-top-color: rgba(51, 65, 85, 0.65);
}

:global(html.theme-dark .sidebar-tree-children) {
  border-left-color: rgba(51, 65, 85, 0.85);
}

:global(html.theme-dark .section-header-action-btn) {
  color: #94a3b8;
}

:global(html.theme-dark .section-header-action-btn:hover) {
  background: rgba(37, 48, 68, 0.8);
  color: #93c5fd;
}

:global(html.theme-dark .new-group-inline-card) {
  border-color: #3b82f6;
  background: #152033;
  box-shadow: 0 4px 12px rgba(2, 6, 23, 0.45);
}

:global(html.theme-dark .new-group-input) {
  color: #f1f5f9;
}

:global(html.theme-dark .new-group-cancel-btn) {
  color: #94a3b8;
}

:global(html.theme-dark .new-group-cancel-btn:hover) {
  background: #25344d;
  color: #f1f5f9;
}

:global(html.theme-dark .ungroup-dropzone) {
  border-color: #3b82f6;
  background: rgba(30, 58, 95, 0.4);
  color: #93c5fd;
}

:global(html.theme-dark .ungroup-dropzone.is-over) {
  background: rgba(37, 99, 235, 0.35);
}

:global(html.theme-dark .sidebar-empty-leaf) {
  color: #64748b;
}

:global(html.theme-dark .sidebar-empty-leaf:hover) {
  background: rgba(37, 48, 68, 0.6);
  color: #93c5fd;
}

:global(html.theme-dark .sidebar-load-more-btn) {
  color: #94a3b8;
}

:global(html.theme-dark .sidebar-load-more-btn:hover:not(:disabled)) {
  background: rgba(37, 48, 68, 0.65);
  color: #e2e8f0;
}

:global(html.theme-dark .project-subsection-toggle) {
  color: #94a3b8;
}

:global(html.theme-dark .project-subsection-toggle:hover) {
  background: rgba(37, 48, 68, 0.65);
  color: #e2e8f0;
}

:global(html.theme-dark .subsection-count) {
  background: rgba(148, 163, 184, 0.16);
  color: #94a3b8;
}

:global(html.theme-dark .project-empty-add-card) {
  border-color: #334155;
  background: rgba(21, 32, 51, 0.6);
  color: #94a3b8;
}

:global(html.theme-dark .project-empty-add-card:hover) {
  border-color: #3b82f6;
  background: rgba(30, 58, 95, 0.45);
  color: #93c5fd;
}
</style>
