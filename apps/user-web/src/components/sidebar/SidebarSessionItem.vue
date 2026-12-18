<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { NInput, NPopover } from 'naive-ui'
import type { SessionSummary } from '../../api/sessions'
import type { ConversationGroup, ConversationGroupColor } from '../../composables/useConversationGroups'
import { t } from '../../composables/i18n'
import SessionActivityLabel from '../session/SessionActivityLabel.vue'

const props = defineProps<{
  session: SessionSummary
  active: boolean
  pinned: boolean
  now: number
  displayTitle: string
  compactTitle: string
  editing: boolean
  editingTitle: string
  renaming: boolean
  deleting: boolean
  unavailableHistory?: boolean
  needsAssistance?: boolean
  scheduledRunning?: boolean
  running?: boolean
  unread?: boolean
  sharedTag?: boolean
  projectTag?: string
  canRename?: boolean
  canDelete?: boolean
  allowGrouping?: boolean
  currentGroupId?: string | null
  groups?: readonly ConversationGroup[]
  nested?: boolean
}>()

const emit = defineEmits<{
  select: [id: string]
  togglePin: [id: string]
  startRename: [session: SessionSummary]
  updateEditingTitle: [value: string]
  commitRename: [session: SessionSummary]
  cancelRename: []
  deleteSession: [id: string]
  assignGroup: [sessionId: string, groupId: string | null]
  createGroupWithSession: [sessionId: string, name: string]
  dragStart: [sessionId: string]
  dragEnd: []
}>()

const menuOpen = ref(false)
const groupExpanded = ref(false)
const creatingInlineGroup = ref(false)
const inlineGroupName = ref('')
const inlineGroupInputRef = ref<HTMLInputElement | null>(null)

const colorDotClass: Record<ConversationGroupColor, string> = {
  blue: 'dot-blue',
  violet: 'dot-violet',
  emerald: 'dot-emerald',
  amber: 'dot-amber',
  rose: 'dot-rose',
  slate: 'dot-slate',
}

const hasMenuActions = computed(() =>
  true // Pin/Unpin is always available; rename/group/delete conditionally appear
)

watch(menuOpen, open => {
  if (!open) {
    groupExpanded.value = false
    creatingInlineGroup.value = false
    inlineGroupName.value = ''
  }
})

function handleRowClick() {
  if (props.editing) return
  emit('select', props.session.id)
}

function handleContextMenu(event: MouseEvent) {
  if (props.editing) return
  event.preventDefault()
  menuOpen.value = true
}

function triggerRename() {
  menuOpen.value = false
  emit('startRename', props.session)
}

function triggerTogglePin() {
  menuOpen.value = false
  emit('togglePin', props.session.id)
}

function triggerDelete() {
  menuOpen.value = false
  emit('deleteSession', props.session.id)
}

function triggerMoveToGroup(groupId: string | null) {
  menuOpen.value = false
  emit('assignGroup', props.session.id, groupId)
}

async function openInlineGroupCreator() {
  creatingInlineGroup.value = true
  inlineGroupName.value = ''
  await nextTick()
  inlineGroupInputRef.value?.focus()
}

function submitInlineGroup() {
  const trimmed = inlineGroupName.value.trim()
  if (!trimmed) return
  menuOpen.value = false
  emit('createGroupWithSession', props.session.id, trimmed)
}

function onDragStart(event: DragEvent) {
  if (!props.allowGrouping || props.editing) {
    event.preventDefault()
    return
  }
  event.dataTransfer?.setData('application/x-movo-session-id', props.session.id)
  event.dataTransfer?.setData('text/plain', props.session.id)
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
  emit('dragStart', props.session.id)
}

function onDragEnd() {
  emit('dragEnd')
}
</script>

<template>
  <div
    class="sidebar-session-row"
    :class="{
      'is-active': active,
      'is-editing': editing,
      'is-menu-open': menuOpen,
      'is-nested': nested,
      'is-deleting': deleting,
    }"
    :draggable="Boolean(allowGrouping && !editing)"
    role="button"
    tabindex="0"
    @click="handleRowClick"
    @contextmenu="handleContextMenu"
    @keydown.enter.prevent="handleRowClick"
    @keydown.space.prevent="handleRowClick"
    @dragstart="onDragStart"
    @dragend="onDragEnd"
  >
    <n-input
      v-if="editing"
      :value="editingTitle"
      size="small"
      class="min-w-0 flex-1"
      :data-session-title-input="session.id"
      :disabled="renaming"
      @update:value="emit('updateEditingTitle', $event)"
      @click.stop
      @dblclick.stop
      @blur="emit('commitRename', session)"
      @keydown.enter.prevent="emit('commitRename', session)"
      @keydown.esc.prevent="emit('cancelRename')"
    />

    <template v-else>
      <div
        class="session-title-wrap"
        :title="displayTitle"
        @dblclick.stop="canRename && emit('startRename', session)"
      >
        <span class="session-title-text">{{ compactTitle }}</span>
      </div>

      <span
        v-if="projectTag"
        class="session-kind-tag is-project"
        :title="projectTag"
      >
        {{ projectTag }}
      </span>
      <span
        v-else-if="sharedTag"
        class="session-kind-tag is-shared"
        :aria-label="t('session.sharedWithMe.badge')"
        :title="t('session.sharedWithMe.badge')"
      >
        {{ t('session.sharedWithMe.badge') }}
      </span>

      <span
        v-if="unavailableHistory"
        class="session-kind-tag is-readonly"
        :title="t('app.sidebar.project_folder_unavailable')"
      >
        {{ t('app.sidebar.project_history_only') }}
      </span>

      <span
        v-if="needsAssistance"
        class="session-assist-pill"
        :aria-label="t('app.sidebar.session_needs_assistance')"
        :title="t('app.sidebar.session_needs_assistance')"
      >
        {{ t('app.sidebar.session_needs_assistance_short') }}
      </span>
      <span
        v-else-if="scheduledRunning"
        class="session-running-clock"
        :aria-label="t('projectDialog.scheduledRunning')"
        :title="t('projectDialog.scheduledRunning')"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3 2" />
        </svg>
      </span>
      <span
        v-else-if="running"
        class="session-running-dot"
        :aria-label="t('app.sidebar.session_running')"
        :title="t('app.sidebar.session_running')"
      >
        <i />
      </span>
      <span
        v-else-if="unread"
        class="session-unread-dot"
        :aria-label="t('app.sidebar.session_unread')"
        :title="t('app.sidebar.session_unread')"
      />

      <SessionActivityLabel
        class="session-time-meta"
        :session="session"
        :now="now"
      />

      <div v-if="hasMenuActions" class="session-hover-actions" @click.stop>
        <button
          v-if="pinned"
          type="button"
          class="session-quick-btn is-pinned-btn"
          :aria-label="t('app.unpin')"
          :title="t('app.unpin')"
          @click.stop="emit('togglePin', session.id)"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M9 3h6l-1 6 3 3v2H7v-2l3-3-1-6Z" />
            <path d="M12 14v7" />
          </svg>
        </button>

        <n-popover
          v-model:show="menuOpen"
          trigger="click"
          placement="bottom-end"
          :show-arrow="false"
          raw
        >
          <template #trigger>
            <button
              type="button"
              class="session-quick-btn session-more-btn"
              :class="{ 'is-open': menuOpen }"
              :aria-label="t('app.sidebar.moreActions')"
              :title="t('app.sidebar.moreActions')"
              @click.stop
            >
              <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                <circle cx="3.5" cy="8" r="1.25" />
                <circle cx="8" cy="8" r="1.25" />
                <circle cx="12.5" cy="8" r="1.25" />
              </svg>
            </button>
          </template>

          <div class="session-floating-menu" @click.stop>
            <button type="button" class="menu-row" @click="triggerTogglePin">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M9 3h6l-1 6 3 3v2H7v-2l3-3-1-6Z" />
                <path d="M12 14v7" />
              </svg>
              <span>{{ pinned ? t('app.unpin') : t('app.pin') }}</span>
            </button>

            <button v-if="canRename" type="button" class="menu-row" @click="triggerRename">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M12 20h9" />
                <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
              </svg>
              <span>{{ t('app.sidebar.rename') }}</span>
            </button>

            <template v-if="allowGrouping">
              <button
                type="button"
                class="menu-row menu-row-expandable"
                :aria-expanded="groupExpanded"
                @click="groupExpanded = !groupExpanded"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M3 7.5A2 2 0 0 1 5 5.5h4.2a2 2 0 0 1 1.4.58l1.22 1.22a1.5 1.5 0 0 0 1.06.44H19a2 2 0 0 1 2 2v8.26a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7.5Z" />
                </svg>
                <span>{{ t('app.sidebar.moveToGroup') }}</span>
                <svg
                  class="submenu-chevron"
                  :class="{ 'is-open': groupExpanded }"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.75"
                  aria-hidden="true"
                >
                  <path d="m6 4 4 4-4 4" />
                </svg>
              </button>

              <div v-if="groupExpanded" class="group-picker-panel">
                <button
                  v-for="grp in groups || []"
                  :key="grp.id"
                  type="button"
                  class="group-choice-row"
                  :class="{ 'is-selected': currentGroupId === grp.id }"
                  @click="triggerMoveToGroup(grp.id)"
                >
                  <span class="group-color-dot" :class="colorDotClass[grp.color]" />
                  <span class="group-choice-name">{{ grp.name }}</span>
                  <svg v-if="currentGroupId === grp.id" class="group-check" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                    <path d="m3.5 8.5 3 3 6-6.5" />
                  </svg>
                </button>

                <button
                  v-if="currentGroupId"
                  type="button"
                  class="group-choice-row is-ungroup"
                  @click="triggerMoveToGroup(null)"
                >
                  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
                    <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
                  </svg>
                  <span>{{ t('app.sidebar.removeFromGroup') }}</span>
                </button>

                <button
                  v-if="!creatingInlineGroup"
                  type="button"
                  class="group-choice-row is-create-new"
                  @click="openInlineGroupCreator"
                >
                  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
                    <path d="M8 3.5v9M3.5 8h9" />
                  </svg>
                  <span>{{ t('app.sidebar.createGroupAndMove') }}</span>
                </button>

                <form v-else class="inline-group-form" @submit.prevent="submitInlineGroup">
                  <input
                    ref="inlineGroupInputRef"
                    v-model="inlineGroupName"
                    type="text"
                    maxlength="80"
                    :placeholder="t('app.sidebar.groupNamePlaceholder')"
                    @keydown.esc.stop.prevent="creatingInlineGroup = false"
                  />
                  <button type="submit" :disabled="!inlineGroupName.trim()" :title="t('app.sidebar.confirm')">
                    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                      <path d="m3.5 8.5 3 3 6-6.5" />
                    </svg>
                  </button>
                </form>
              </div>
            </template>

            <template v-if="canDelete">
              <div class="menu-divider" />
              <button
                type="button"
                class="menu-row is-danger"
                :disabled="deleting"
                @click="triggerDelete"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M3 6h18" />
                  <path d="M8 6V4h8v2" />
                  <path d="M19 6l-1 14H6L5 6" />
                  <path d="M10 11v6" />
                  <path d="M14 11v6" />
                </svg>
                <span>{{ t('app.sidebar.deleteSession') }}</span>
              </button>
            </template>
          </div>
        </n-popover>
      </div>
    </template>
  </div>
</template>

<style scoped>
.sidebar-session-row {
  position: relative;
  display: flex;
  width: 100%;
  min-width: 0;
  min-height: 33px;
  align-items: center;
  gap: 6px;
  padding: 4px 8px 4px 10px;
  border: 1px solid transparent;
  border-radius: 9px;
  color: #475569;
  font-size: 13px;
  line-height: 1.35;
  text-align: left;
  cursor: pointer;
  user-select: none;
  transition: background-color 0.14s ease, color 0.14s ease, border-color 0.14s ease, box-shadow 0.14s ease;
}

.sidebar-session-row.is-nested {
  min-height: 31px;
  padding: 3.5px 8px 3.5px 9px;
  font-size: 12.75px;
}

.sidebar-session-row:hover,
.sidebar-session-row.is-menu-open {
  background: rgba(226, 232, 240, 0.56);
  color: #0f172a;
}

.sidebar-session-row:focus-visible {
  outline: 2px solid #3b82f6;
  outline-offset: -2px;
}

.sidebar-session-row.is-active {
  background: #ffffff;
  border-color: rgba(203, 213, 225, 0.85);
  color: #1d4ed8;
  font-weight: 560;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.05);
}

.sidebar-session-row.is-active::before {
  content: '';
  position: absolute;
  left: 3px;
  top: 7px;
  bottom: 7px;
  width: 2.5px;
  border-radius: 999px;
  background: #2563eb;
}

.session-title-wrap {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.session-title-text {
  letter-spacing: -0.005em;
}

.session-kind-tag {
  flex: none;
  max-width: 72px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 500;
  line-height: 1.45;
}

.session-kind-tag.is-shared {
  background: #eff6ff;
  color: #2563eb;
}

.session-kind-tag.is-project {
  background: #f1f5f9;
  color: #475569;
}

.session-kind-tag.is-readonly {
  background: #f1f5f9;
  color: #64748b;
}

.session-assist-pill {
  flex: none;
  padding: 1px 7px;
  border-radius: 999px;
  background: #fef3c7;
  color: #b45309;
  font-size: 10px;
  font-weight: 600;
}

.session-running-clock {
  display: inline-flex;
  width: 20px;
  height: 20px;
  flex: none;
  align-items: center;
  justify-content: center;
  border-radius: 999px;
  background: #eff6ff;
  color: #2563eb;
}

.session-running-clock svg {
  width: 13px;
  height: 13px;
  animation: pulse-opacity 1.6s ease-in-out infinite;
}

.session-running-dot {
  display: inline-flex;
  width: 16px;
  height: 16px;
  flex: none;
  align-items: center;
  justify-content: center;
  border-radius: 999px;
  background: rgba(37, 99, 235, 0.1);
}

.session-running-dot i {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: #3b82f6;
  animation: pulse-opacity 1.4s ease-in-out infinite;
}

.session-unread-dot {
  width: 7px;
  height: 7px;
  flex: none;
  border-radius: 999px;
  background: #2563eb;
}

@keyframes pulse-opacity {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.38; }
}

.session-hover-actions {
  display: none;
  flex: none;
  align-items: center;
  gap: 1px;
  margin-right: -3px;
}

.sidebar-session-row:is(:hover, :focus-within, .is-menu-open) .session-hover-actions {
  display: flex;
}

.sidebar-session-row:is(:hover, :focus-within, .is-menu-open) .session-time-meta {
  display: none;
}

@media (hover: none) {
  .session-hover-actions {
    display: flex;
  }
}

.session-quick-btn {
  display: grid;
  width: 24px;
  height: 24px;
  place-items: center;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #64748b;
  cursor: pointer;
  transition: background-color 0.13s ease, color 0.13s ease;
}

.session-quick-btn svg {
  width: 13.5px;
  height: 13.5px;
}

.session-quick-btn.is-pinned-btn {
  color: #2563eb;
}

.session-quick-btn:hover,
.session-quick-btn.is-open {
  background: rgba(255, 255, 255, 0.92);
  color: #0f172a;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.06);
}

.session-quick-btn:focus-visible {
  outline: 2px solid #3b82f6;
  outline-offset: 1px;
}

.session-floating-menu {
  min-width: 186px;
  max-width: 236px;
  padding: 5px;
  border: 1px solid #e2e8f0;
  border-radius: 11px;
  background: #ffffff;
  box-shadow: 0 12px 30px -4px rgba(15, 23, 42, 0.14), 0 4px 10px -2px rgba(15, 23, 42, 0.06);
}

.menu-row {
  display: flex;
  width: 100%;
  min-height: 31px;
  align-items: center;
  gap: 8px;
  padding: 5px 9px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: #334155;
  font-size: 12.5px;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.12s ease, color 0.12s ease;
}

.menu-row svg {
  width: 14px;
  height: 14px;
  flex: none;
  color: #64748b;
}

.menu-row:hover:not(:disabled) {
  background: #f1f5f9;
  color: #0f172a;
}

.menu-row:hover:not(:disabled) svg {
  color: #2563eb;
}

.menu-row.is-danger {
  color: #dc2626;
}

.menu-row.is-danger svg {
  color: #ef4444;
}

.menu-row.is-danger:hover:not(:disabled) {
  background: #fef2f2;
  color: #b91c1c;
}

.menu-row.is-danger:hover:not(:disabled) svg {
  color: #dc2626;
}

.menu-row-expandable .submenu-chevron {
  margin-left: auto;
  width: 12px;
  height: 12px;
  transition: transform 0.15s ease;
}

.menu-row-expandable .submenu-chevron.is-open {
  transform: rotate(90deg);
}

.group-picker-panel {
  margin: 2px 2px 4px;
  padding: 4px;
  border-radius: 8px;
  background: #f8fafc;
  border: 1px solid #eef2f7;
}

.group-choice-row {
  display: flex;
  width: 100%;
  min-height: 28px;
  align-items: center;
  gap: 7px;
  padding: 4px 7px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #475569;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.12s ease, color 0.12s ease;
}

.group-choice-row:hover {
  background: #e2e8f0;
  color: #0f172a;
}

.group-choice-row.is-selected {
  color: #1d4ed8;
  font-weight: 600;
}

.group-choice-row.is-ungroup {
  color: #64748b;
}

.group-choice-row.is-create-new {
  color: #2563eb;
  font-weight: 500;
}

.group-choice-row svg {
  width: 13px;
  height: 13px;
  flex: none;
}

.group-choice-name {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.group-check {
  color: #2563eb;
}

.group-color-dot {
  width: 8px;
  height: 8px;
  flex: none;
  border-radius: 999px;
}

.dot-blue { background: #3b82f6; }
.dot-violet { background: #8b5cf6; }
.dot-emerald { background: #10b981; }
.dot-amber { background: #f59e0b; }
.dot-rose { background: #f43f5e; }
.dot-slate { background: #64748b; }

.inline-group-form {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 2px;
}

.inline-group-form input {
  min-width: 0;
  flex: 1;
  height: 27px;
  padding: 0 7px;
  border: 1px solid #cbd5e1;
  border-radius: 6px;
  background: #ffffff;
  color: #0f172a;
  font-size: 12px;
  outline: none;
}

.inline-group-form input:focus {
  border-color: #3b82f6;
  box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.16);
}

.inline-group-form button {
  display: grid;
  width: 27px;
  height: 27px;
  flex: none;
  place-items: center;
  border: 0;
  border-radius: 6px;
  background: #2563eb;
  color: #ffffff;
  cursor: pointer;
}

.inline-group-form button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.inline-group-form button svg {
  width: 13px;
  height: 13px;
}

.menu-divider {
  height: 1px;
  margin: 4px 4px;
  background: #f1f5f9;
}

:global(html.theme-dark .sidebar-session-row) {
  color: #cbd5e1;
}

:global(html.theme-dark .sidebar-session-row:hover),
:global(html.theme-dark .sidebar-session-row.is-menu-open) {
  background: rgba(37, 48, 68, 0.72);
  color: #f8fafc;
}

:global(html.theme-dark .sidebar-session-row.is-active) {
  background: #1b2e4b;
  border-color: #314b70;
  color: #dbeafe;
  box-shadow: 0 1px 3px rgba(2, 6, 23, 0.35);
}

:global(html.theme-dark .sidebar-session-row.is-active::before) {
  background: #60a5fa;
}

:global(html.theme-dark .session-kind-tag.is-shared) {
  background: rgba(37, 99, 235, 0.22);
  color: #93c5fd;
}

:global(html.theme-dark .session-kind-tag.is-project),
:global(html.theme-dark .session-kind-tag.is-readonly) {
  background: #253044;
  color: #94a3b8;
}

:global(html.theme-dark .session-assist-pill) {
  background: rgba(180, 83, 9, 0.28);
  color: #fcd34d;
}

:global(html.theme-dark .session-running-clock) {
  background: rgba(37, 99, 235, 0.22);
  color: #93c5fd;
}

:global(html.theme-dark .session-unread-dot) {
  background: #60a5fa;
}

:global(html.theme-dark .session-quick-btn) {
  color: #94a3b8;
}

:global(html.theme-dark .session-quick-btn.is-pinned-btn) {
  color: #60a5fa;
}

:global(html.theme-dark .session-quick-btn:hover),
:global(html.theme-dark .session-quick-btn.is-open) {
  background: #2b3a52;
  color: #f8fafc;
}

:global(html.theme-dark .session-floating-menu) {
  border-color: #334155;
  background: #182234;
  box-shadow: 0 16px 36px rgba(2, 6, 23, 0.58);
}

:global(html.theme-dark .session-floating-menu .menu-row) {
  color: #e2e8f0;
}

:global(html.theme-dark .session-floating-menu .menu-row svg) {
  color: #94a3b8;
}

:global(html.theme-dark .session-floating-menu .menu-row:hover:not(:disabled)) {
  background: #25344d;
  color: #ffffff;
}

:global(html.theme-dark .session-floating-menu .menu-row:hover:not(:disabled) svg) {
  color: #93c5fd;
}

:global(html.theme-dark .session-floating-menu .menu-row.is-danger) {
  color: #fca5a5;
}

:global(html.theme-dark .session-floating-menu .menu-row.is-danger svg) {
  color: #f87171;
}

:global(html.theme-dark .session-floating-menu .menu-row.is-danger:hover:not(:disabled)) {
  background: rgba(220, 38, 38, 0.2);
  color: #fecaca;
}

:global(html.theme-dark .session-floating-menu .group-picker-panel) {
  background: #111927;
  border-color: #263348;
}

:global(html.theme-dark .session-floating-menu .group-choice-row) {
  color: #cbd5e1;
}

:global(html.theme-dark .session-floating-menu .group-choice-row:hover) {
  background: #223047;
  color: #ffffff;
}

:global(html.theme-dark .session-floating-menu .group-choice-row.is-selected) {
  color: #93c5fd;
}

:global(html.theme-dark .session-floating-menu .group-choice-row.is-create-new) {
  color: #60a5fa;
}

:global(html.theme-dark .session-floating-menu .inline-group-form input) {
  border-color: #334155;
  background: #0b1220;
  color: #f1f5f9;
}

:global(html.theme-dark .session-floating-menu .menu-divider) {
  background: #293548;
}
</style>
