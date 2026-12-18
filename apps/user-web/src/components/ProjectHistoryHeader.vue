<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { NPopover, useMessage } from 'naive-ui'
import { t } from '../composables/i18n'
import type { ProjectGroup } from '../composables/code/projectHistoryVisibility'

const props = defineProps<{
  group: ProjectGroup
  expanded: boolean
  active?: boolean
  createSession?: (workspaceId: string) => unknown
  relocateProject?: (id: string) => Promise<void>
  removeProject?: (id: string) => Promise<void>
}>()

const emit = defineEmits<{ toggle: [] }>()

const busy = ref(false)
const menuOpen = ref(false)
const confirmingRemove = ref(false)
const message = useMessage()

const isLocal = computed(() => !props.group.location || props.group.location === 'local')
const canCreateSession = computed(() => isLocal.value && !props.group.unavailable && Boolean(props.createSession))
const canRelocate = computed(() => isLocal.value && Boolean(props.group.unavailable) && Boolean(props.relocateProject))
const canArchive = computed(() => isLocal.value && Boolean(props.removeProject))
const hasMoreMenu = computed(() => isLocal.value && (canArchive.value || canRelocate.value || canCreateSession.value))

watch(menuOpen, open => {
  if (!open) confirmingRemove.value = false
})

function handleCreateSession() {
  if (!canCreateSession.value || !props.createSession) return
  menuOpen.value = false
  props.createSession(props.group.workspaceId)
}

async function relocate() {
  if (busy.value || !props.relocateProject) return
  busy.value = true
  try {
    await props.relocateProject(props.group.workspaceId)
    menuOpen.value = false
  } catch {
    message.error(t('code.history.relocateFailed'))
  } finally {
    busy.value = false
  }
}

async function remove() {
  if (busy.value || !props.removeProject) return
  busy.value = true
  try {
    await props.removeProject(props.group.workspaceId)
    menuOpen.value = false
    confirmingRemove.value = false
  } catch {
    message.error(t('projectDialog.removeFailed'))
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div
    class="project-history-heading"
    :class="{
      'is-menu-open': menuOpen,
      'is-active': active,
      'is-unavailable': group.unavailable && isLocal,
    }"
  >
    <button
      type="button"
      class="project-main-trigger"
      :aria-expanded="expanded"
      :title="group.title"
      @click="emit('toggle')"
    >
      <svg
        class="project-chevron"
        :class="{ 'is-expanded': expanded }"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="m6 4 4 4-4 4" />
      </svg>
      <span class="project-folder-icon" :class="{ 'is-archived': group.location === 'archived', 'is-warning': group.unavailable && isLocal }">
        <svg v-if="group.location === 'archived'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M3 4h18v5H3zM5 9v11h14V9M10 13h4" />
        </svg>
        <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M3 7.5A2 2 0 0 1 5 5.5h4.2a2 2 0 0 1 1.4.58l1.22 1.22a1.5 1.5 0 0 0 1.06.44H19a2 2 0 0 1 2 2v8.26a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7.5Z" />
        </svg>
      </span>
      <span class="project-title">{{ group.title }}</span>
      <span
        v-if="group.unavailable && isLocal && !relocateProject"
        class="project-missing-badge"
      >
        {{ t('code.history.folder_missing') }}
      </span>
      <span
        v-else-if="group.items.length > 0"
        class="project-count-badge"
      >
        {{ group.items.length }}
      </span>
    </button>

    <button
      v-if="canRelocate"
      type="button"
      :disabled="busy"
      class="project-relocate-pill"
      @click.stop="relocate"
    >
      {{ t('code.history.relocate') }}
    </button>

    <div v-if="canCreateSession || hasMoreMenu" class="project-actions">
      <button
        v-if="canCreateSession"
        type="button"
        class="project-icon-btn project-create-session-btn"
        :aria-label="t('projectDialog.newProjectSessionNamed', { name: group.title })"
        :title="t('projectDialog.newProjectSession')"
        @click.stop="handleCreateSession"
      >
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
          <path d="M8 3.25v9.5M3.25 8h9.5" />
        </svg>
      </button>

      <n-popover
        v-if="hasMoreMenu"
        v-model:show="menuOpen"
        trigger="click"
        placement="bottom-end"
        :show-arrow="false"
        raw
      >
        <template #trigger>
          <button
            type="button"
            :disabled="busy"
            class="project-icon-btn project-more-button"
            :class="{ 'is-open': menuOpen }"
            :aria-label="t('projectDialog.moreNamed', { name: group.title })"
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

        <div class="sidebar-floating-menu project-options-popover" @click.stop>
          <template v-if="!confirmingRemove">
            <button
              v-if="canCreateSession"
              type="button"
              class="sidebar-menu-item"
              @click="handleCreateSession"
            >
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true">
                <path d="M8 3.25v9.5M3.25 8h9.5" />
              </svg>
              <span>{{ t('projectDialog.newProjectSession') }}</span>
            </button>

            <button
              v-if="canRelocate"
              type="button"
              class="sidebar-menu-item"
              :disabled="busy"
              @click="relocate"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M3 7.5h6l2 2h10v9.5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7.5Z" />
                <path d="M12 11v6m-3-3 3-3 3 3" />
              </svg>
              <span>{{ t('code.history.relocate') }}</span>
            </button>

            <div v-if="(canCreateSession || canRelocate) && canArchive" class="sidebar-menu-divider" />

            <button
              v-if="canArchive"
              type="button"
              class="sidebar-menu-item is-warning-item project-remove-menu-item"
              :disabled="busy"
              :aria-label="t('projectDialog.removeNamed', { name: group.title })"
              @click="confirmingRemove = true"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M3 4h18v5H3zM5 9v11h14V9M10 13h4" />
              </svg>
              <span>{{ t('projectDialog.remove') }}</span>
            </button>
          </template>

          <div v-else class="project-confirm-card">
            <div class="project-confirm-title">{{ t('projectDialog.remove') }}</div>
            <p class="project-confirm-desc">{{ t('projectDialog.removeConfirm', { name: group.title }) }}</p>
            <div class="project-confirm-actions">
              <button
                type="button"
                class="project-confirm-keep"
                :disabled="busy"
                @click="confirmingRemove = false"
              >
                {{ t('projectDialog.keep') }}
              </button>
              <button
                type="button"
                class="project-confirm-submit"
                :disabled="busy"
                @click="remove"
              >
                {{ t('projectDialog.remove') }}
              </button>
            </div>
          </div>
        </div>
      </n-popover>
    </div>
  </div>
</template>

<style scoped>
.project-history-heading {
  position: relative;
  display: flex;
  align-items: center;
  gap: 2px;
  min-height: 31px;
  padding-right: 4px;
  border-radius: 8px;
  transition: background-color 0.15s ease;
}

.project-history-heading:hover,
.project-history-heading.is-menu-open {
  background: rgba(226, 232, 240, 0.55);
}

.project-history-heading.is-active {
  background: rgba(219, 234, 254, 0.5);
}

.project-main-trigger {
  display: flex;
  min-width: 0;
  flex: 1;
  align-items: center;
  gap: 5px;
  min-height: 30px;
  padding: 3px 4px 3px 8px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #475569;
  font-size: 12.5px;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
}

.project-main-trigger:focus-visible {
  outline: 2px solid #3b82f6;
  outline-offset: -2px;
}

.project-chevron {
  width: 13px;
  height: 13px;
  flex: none;
  color: #94a3b8;
  transition: transform 0.16s ease, color 0.16s ease;
}

.project-chevron.is-expanded {
  transform: rotate(90deg);
}

.project-history-heading:hover .project-chevron {
  color: #64748b;
}

.project-folder-icon {
  display: inline-flex;
  width: 14.5px;
  height: 14.5px;
  flex: none;
  align-items: center;
  justify-content: center;
  color: #3b82f6;
}

.project-folder-icon svg {
  width: 14px;
  height: 14px;
}

.project-folder-icon.is-archived {
  color: #94a3b8;
}

.project-folder-icon.is-warning {
  color: #d97706;
}

.project-title {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  letter-spacing: -0.005em;
}

.project-count-badge {
  flex: none;
  min-width: 16px;
  padding: 0 5px;
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.14);
  color: #64748b;
  font-size: 10px;
  font-weight: 500;
  line-height: 16px;
  text-align: center;
}

.project-missing-badge {
  flex: none;
  padding: 1px 6px;
  border-radius: 999px;
  background: #fef3c7;
  color: #b45309;
  font-size: 10px;
  font-weight: 500;
}

.project-relocate-pill {
  flex: none;
  padding: 2px 7px;
  border: 1px solid #bfdbfe;
  border-radius: 6px;
  background: #eff6ff;
  color: #2563eb;
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}

.project-relocate-pill:hover:not(:disabled) {
  background: #dbeafe;
  border-color: #93c5fd;
}

.project-actions {
  display: none;
  flex: none;
  align-items: center;
  gap: 2px;
}

.project-history-heading:is(:hover, :focus-within, .is-menu-open) .project-actions {
  display: flex;
}

.project-history-heading:is(:hover, :focus-within, .is-menu-open) .project-count-badge {
  display: none;
}

@media (hover: none) {
  .project-actions {
    display: flex;
  }
}

.project-icon-btn {
  display: grid;
  width: 26px;
  height: 26px;
  place-items: center;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: #64748b;
  cursor: pointer;
  transition: background-color 0.14s ease, color 0.14s ease;
}

.project-icon-btn svg {
  width: 14px;
  height: 14px;
}

.project-icon-btn:hover:not(:disabled),
.project-icon-btn.is-open {
  background: rgba(255, 255, 255, 0.9);
  color: #1e293b;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.06);
}

.project-create-session-btn:hover:not(:disabled) {
  color: #2563eb;
}

.project-icon-btn:focus-visible {
  outline: 2px solid #3b82f6;
  outline-offset: 1px;
}

.project-icon-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.project-options-popover {
  min-width: 184px;
  max-width: 248px;
  padding: 5px;
  border: 1px solid #e2e8f0;
  border-radius: 11px;
  background: #ffffff;
  box-shadow: 0 10px 28px -4px rgba(15, 23, 42, 0.14), 0 3px 8px -2px rgba(15, 23, 42, 0.06);
}

.sidebar-menu-item {
  display: flex;
  width: 100%;
  min-height: 32px;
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

.sidebar-menu-item svg {
  width: 14px;
  height: 14px;
  flex: none;
  color: #64748b;
}

.sidebar-menu-item:hover:not(:disabled) {
  background: #f1f5f9;
  color: #0f172a;
}

.sidebar-menu-item:hover:not(:disabled) svg {
  color: #2563eb;
}

.sidebar-menu-item.is-warning-item:hover:not(:disabled) {
  background: #fff7ed;
  color: #c2410c;
}

.sidebar-menu-item.is-warning-item:hover:not(:disabled) svg {
  color: #ea580c;
}

.sidebar-menu-divider {
  height: 1px;
  margin: 4px 4px;
  background: #f1f5f9;
}

.project-confirm-card {
  padding: 6px 6px 4px;
}

.project-confirm-title {
  color: #0f172a;
  font-size: 12.5px;
  font-weight: 600;
}

.project-confirm-desc {
  margin: 5px 0 10px;
  color: #64748b;
  font-size: 11.5px;
  line-height: 1.5;
}

.project-confirm-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}

.project-confirm-keep,
.project-confirm-submit {
  height: 28px;
  padding: 0 10px;
  border-radius: 7px;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 0.14s ease, color 0.14s ease;
}

.project-confirm-keep {
  border: 1px solid #e2e8f0;
  background: #ffffff;
  color: #475569;
}

.project-confirm-keep:hover:not(:disabled) {
  background: #f8fafc;
}

.project-confirm-submit {
  border: 0;
  background: #ea580c;
  color: #ffffff;
}

.project-confirm-submit:hover:not(:disabled) {
  background: #c2410c;
}

:global(html.theme-dark .project-history-heading:hover),
:global(html.theme-dark .project-history-heading.is-menu-open) {
  background: rgba(37, 48, 68, 0.72);
}

:global(html.theme-dark .project-history-heading.is-active) {
  background: rgba(30, 58, 95, 0.55);
}

:global(html.theme-dark .project-main-trigger) {
  color: #e2e8f0;
}

:global(html.theme-dark .project-folder-icon) {
  color: #60a5fa;
}

:global(html.theme-dark .project-folder-icon.is-archived) {
  color: #64748b;
}

:global(html.theme-dark .project-folder-icon.is-warning) {
  color: #fbbf24;
}

:global(html.theme-dark .project-count-badge) {
  background: rgba(148, 163, 184, 0.16);
  color: #94a3b8;
}

:global(html.theme-dark .project-missing-badge) {
  background: rgba(180, 83, 9, 0.28);
  color: #fcd34d;
}

:global(html.theme-dark .project-relocate-pill) {
  border-color: #2b4c7e;
  background: #172a46;
  color: #93c5fd;
}

:global(html.theme-dark .project-relocate-pill:hover:not(:disabled)) {
  background: #1e3a5f;
}

:global(html.theme-dark .project-icon-btn) {
  color: #94a3b8;
}

:global(html.theme-dark .project-icon-btn:hover:not(:disabled)),
:global(html.theme-dark .project-icon-btn.is-open) {
  background: #2b3a52;
  color: #f1f5f9;
}

:global(html.theme-dark .project-create-session-btn:hover:not(:disabled)) {
  color: #93c5fd;
}

:global(html.theme-dark .project-options-popover) {
  border-color: #334155;
  background: #182234;
  box-shadow: 0 16px 36px rgba(2, 6, 23, 0.55);
}

:global(html.theme-dark .project-options-popover .sidebar-menu-item) {
  color: #e2e8f0;
}

:global(html.theme-dark .project-options-popover .sidebar-menu-item svg) {
  color: #94a3b8;
}

:global(html.theme-dark .project-options-popover .sidebar-menu-item:hover:not(:disabled)) {
  background: #25344d;
  color: #ffffff;
}

:global(html.theme-dark .project-options-popover .sidebar-menu-item:hover:not(:disabled) svg) {
  color: #93c5fd;
}

:global(html.theme-dark .project-options-popover .sidebar-menu-item.is-warning-item:hover:not(:disabled)) {
  background: rgba(194, 65, 12, 0.22);
  color: #fdba74;
}

:global(html.theme-dark .project-options-popover .sidebar-menu-item.is-warning-item:hover:not(:disabled) svg) {
  color: #fb923c;
}

:global(html.theme-dark .project-options-popover .sidebar-menu-divider) {
  background: #293548;
}

:global(html.theme-dark .project-confirm-title) {
  color: #f1f5f9;
}

:global(html.theme-dark .project-confirm-desc) {
  color: #94a3b8;
}

:global(html.theme-dark .project-confirm-keep) {
  border-color: #334155;
  background: #1e293b;
  color: #cbd5e1;
}

:global(html.theme-dark .project-confirm-keep:hover:not(:disabled)) {
  background: #29374e;
}
</style>
