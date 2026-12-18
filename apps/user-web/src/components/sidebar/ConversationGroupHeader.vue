<script setup lang="ts">
import { nextTick, ref } from 'vue'
import { NPopover } from 'naive-ui'
import {
  CONVERSATION_GROUP_COLORS,
  type ConversationGroupColor,
  type ResolvedConversationGroup,
} from '../../composables/useConversationGroups'
import { t } from '../../composables/i18n'

const props = defineProps<{
  group: ResolvedConversationGroup
  expanded: boolean
  hasActiveChild?: boolean
  dropActive?: boolean
}>()

const emit = defineEmits<{
  toggle: []
  createSession: [groupId: string]
  rename: [groupId: string, name: string]
  changeColor: [groupId: string, color: ConversationGroupColor]
  remove: [groupId: string]
  dropSession: [groupId: string, sessionId: string]
  dragOverChange: [groupId: string | null]
}>()

const menuOpen = ref(false)
const editing = ref(false)
const draftName = ref('')
const renameInputRef = ref<HTMLInputElement | null>(null)

const folderColorClass: Record<ConversationGroupColor, string> = {
  blue: 'tone-blue',
  violet: 'tone-violet',
  emerald: 'tone-emerald',
  amber: 'tone-amber',
  rose: 'tone-rose',
  slate: 'tone-slate',
}

async function beginRename() {
  menuOpen.value = false
  editing.value = true
  draftName.value = props.group.name
  await nextTick()
  renameInputRef.value?.focus()
  renameInputRef.value?.select()
}

function commitRename() {
  if (!editing.value) return
  const trimmed = draftName.value.trim()
  editing.value = false
  if (trimmed && trimmed !== props.group.name) {
    emit('rename', props.group.id, trimmed)
  }
}

function cancelRename() {
  editing.value = false
  draftName.value = ''
}

function triggerNewChat() {
  menuOpen.value = false
  emit('createSession', props.group.id)
}

function selectColor(color: ConversationGroupColor) {
  emit('changeColor', props.group.id, color)
}

function triggerRemove() {
  menuOpen.value = false
  emit('remove', props.group.id)
}

function handleDragOver(event: DragEvent) {
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
  emit('dragOverChange', props.group.id)
}

function handleDragLeave(event: DragEvent) {
  const current = event.currentTarget as HTMLElement | null
  const related = event.relatedTarget as Node | null
  if (current && related && current.contains(related)) return
  emit('dragOverChange', null)
}

function handleDrop(event: DragEvent) {
  event.preventDefault()
  emit('dragOverChange', null)
  const sid =
    event.dataTransfer?.getData('application/x-movo-session-id') ||
    event.dataTransfer?.getData('text/plain') ||
    ''
  if (sid.trim()) {
    emit('dropSession', props.group.id, sid.trim())
  }
}
</script>

<template>
  <div
    class="conv-group-header"
    :class="{
      'is-menu-open': menuOpen,
      'is-drop-target': dropActive,
      'has-active-child': hasActiveChild && !expanded,
    }"
    @dragover="handleDragOver"
    @dragleave="handleDragLeave"
    @drop="handleDrop"
  >
    <form v-if="editing" class="conv-group-rename-form" @submit.prevent="commitRename">
      <span class="conv-group-folder" :class="folderColorClass[group.color]">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M3 7.5A2 2 0 0 1 5 5.5h4.2a2 2 0 0 1 1.4.58l1.22 1.22a1.5 1.5 0 0 0 1.06.44H19a2 2 0 0 1 2 2v8.26a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7.5Z" />
        </svg>
      </span>
      <input
        ref="renameInputRef"
        v-model="draftName"
        type="text"
        maxlength="80"
        class="conv-group-rename-input"
        @blur="commitRename"
        @keydown.esc.stop.prevent="cancelRename"
      />
    </form>

    <template v-else>
      <button
        type="button"
        class="conv-group-main"
        :aria-expanded="expanded"
        :title="group.name"
        @click="emit('toggle')"
        @dblclick.stop="beginRename"
      >
        <svg
          class="conv-group-chevron"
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
        <span class="conv-group-folder" :class="folderColorClass[group.color]">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M3 7.5A2 2 0 0 1 5 5.5h4.2a2 2 0 0 1 1.4.58l1.22 1.22a1.5 1.5 0 0 0 1.06.44H19a2 2 0 0 1 2 2v8.26a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7.5Z" />
          </svg>
        </span>
        <span class="conv-group-name" :class="`name-${group.color}`">{{ group.name }}</span>
        <span class="conv-group-count" :class="`badge-${group.color}`">{{ group.items.length }}</span>
      </button>

      <div class="conv-group-actions">
        <button
          type="button"
          class="conv-group-btn is-plus"
          :aria-label="t('app.sidebar.newChatInGroup')"
          :title="t('app.sidebar.newChatInGroup')"
          @click.stop="triggerNewChat"
        >
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
            <path d="M8 3.25v9.5M3.25 8h9.5" />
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
              class="conv-group-btn"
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

          <div class="conv-group-popover" @click.stop>
            <button type="button" class="group-menu-item" @click="triggerNewChat">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
                <path d="M8 3.25v9.5M3.25 8h9.5" />
              </svg>
              <span>{{ t('app.sidebar.newChatInGroup') }}</span>
            </button>

            <button type="button" class="group-menu-item" @click="beginRename">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M12 20h9" />
                <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
              </svg>
              <span>{{ t('app.sidebar.renameGroup') }}</span>
            </button>

            <div class="group-color-section">
              <span class="group-color-label">{{ t('app.sidebar.groupColor') }}</span>
              <div class="group-color-swatches">
                <button
                  v-for="swatch in CONVERSATION_GROUP_COLORS"
                  :key="swatch"
                  type="button"
                  class="color-swatch-btn"
                  :class="[`swatch-${swatch}`, { 'is-selected': group.color === swatch }]"
                  :aria-label="swatch"
                  @click="selectColor(swatch)"
                />
              </div>
            </div>

            <div class="group-menu-divider" />

            <button type="button" class="group-menu-item is-danger" @click="triggerRemove">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M3 6h18" />
                <path d="M8 6V4h8v2" />
                <path d="M19 6l-1 14H6L5 6" />
              </svg>
              <span>{{ t('app.sidebar.deleteGroupHint') }}</span>
            </button>
          </div>
        </n-popover>
      </div>
    </template>
  </div>
</template>

<style scoped>
.conv-group-header {
  display: flex;
  align-items: center;
  gap: 2px;
  min-height: 30px;
  padding-right: 4px;
  border: 1px solid transparent;
  border-radius: 8px;
  transition: background-color 0.14s ease, border-color 0.14s ease, box-shadow 0.14s ease;
}

.conv-group-header:hover,
.conv-group-header.is-menu-open {
  background: rgba(226, 232, 240, 0.54);
}

.conv-group-header.has-active-child {
  background: rgba(219, 234, 254, 0.45);
}

.conv-group-header.is-drop-target {
  background: #eff6ff;
  border-color: #60a5fa;
  box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.16);
}

.conv-group-main {
  display: flex;
  min-width: 0;
  flex: 1;
  align-items: center;
  gap: 5px;
  min-height: 29px;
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

.conv-group-main:focus-visible {
  outline: 2px solid #3b82f6;
  outline-offset: -2px;
}

.conv-group-chevron {
  width: 12.5px;
  height: 12.5px;
  flex: none;
  color: #94a3b8;
  transition: transform 0.16s ease, color 0.16s ease;
}

.conv-group-chevron.is-expanded {
  transform: rotate(90deg);
}

.conv-group-folder {
  display: inline-flex;
  width: 14px;
  height: 14px;
  flex: none;
  align-items: center;
  justify-content: center;
}

.conv-group-folder svg {
  width: 13.5px;
  height: 13.5px;
}

.tone-blue { color: #3b82f6; }
.tone-violet { color: #8b5cf6; }
.tone-emerald { color: #10b981; }
.tone-amber { color: #f59e0b; }
.tone-rose { color: #f43f5e; }
.tone-slate { color: #64748b; }

.name-blue { color: #1d4ed8; }
.name-violet { color: #6d28d9; }
.name-emerald { color: #047857; }
.name-amber { color: #b45309; }
.name-rose { color: #be123c; }
.name-slate { color: #475569; }

.conv-group-name {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.conv-group-count {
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

.badge-blue { background: rgba(59, 130, 246, 0.12); color: #2563eb; }
.badge-violet { background: rgba(139, 92, 246, 0.12); color: #7c3aed; }
.badge-emerald { background: rgba(16, 185, 129, 0.12); color: #059669; }
.badge-amber { background: rgba(245, 158, 11, 0.14); color: #b45309; }
.badge-rose { background: rgba(244, 63, 94, 0.12); color: #e11d48; }
.badge-slate { background: rgba(148, 163, 184, 0.16); color: #64748b; }

.conv-group-actions {
  display: none;
  flex: none;
  align-items: center;
  gap: 2px;
}

.conv-group-header:is(:hover, :focus-within, .is-menu-open) .conv-group-actions {
  display: flex;
}

.conv-group-header:is(:hover, :focus-within, .is-menu-open) .conv-group-count {
  display: none;
}

@media (hover: none) {
  .conv-group-actions {
    display: flex;
  }
}

.conv-group-btn {
  display: grid;
  width: 25px;
  height: 25px;
  place-items: center;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #64748b;
  cursor: pointer;
  transition: background-color 0.13s ease, color 0.13s ease;
}

.conv-group-btn svg {
  width: 13.5px;
  height: 13.5px;
}

.conv-group-btn:hover,
.conv-group-btn.is-open {
  background: rgba(255, 255, 255, 0.92);
  color: #0f172a;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.06);
}

.conv-group-btn.is-plus:hover {
  color: #2563eb;
}

.conv-group-rename-form {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 6px;
  padding: 2px 6px 2px 22px;
}

.conv-group-rename-input {
  min-width: 0;
  flex: 1;
  height: 27px;
  padding: 0 8px;
  border: 1px solid #60a5fa;
  border-radius: 7px;
  background: #ffffff;
  color: #0f172a;
  font-size: 12.5px;
  outline: none;
  box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.15);
}

.conv-group-popover {
  min-width: 192px;
  padding: 5px;
  border: 1px solid #e2e8f0;
  border-radius: 11px;
  background: #ffffff;
  box-shadow: 0 12px 30px -4px rgba(15, 23, 42, 0.14), 0 4px 10px -2px rgba(15, 23, 42, 0.06);
}

.group-menu-item {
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

.group-menu-item svg {
  width: 14px;
  height: 14px;
  flex: none;
  color: #64748b;
}

.group-menu-item:hover {
  background: #f1f5f9;
  color: #0f172a;
}

.group-menu-item:hover svg {
  color: #2563eb;
}

.group-menu-item.is-danger {
  color: #dc2626;
}

.group-menu-item.is-danger svg {
  color: #ef4444;
}

.group-menu-item.is-danger:hover {
  background: #fef2f2;
  color: #b91c1c;
}

.group-color-section {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 9px;
}

.group-color-label {
  color: #64748b;
  font-size: 11.5px;
  font-weight: 500;
}

.group-color-swatches {
  display: flex;
  align-items: center;
  gap: 5px;
}

.color-swatch-btn {
  width: 14px;
  height: 14px;
  padding: 0;
  border: 2px solid transparent;
  border-radius: 999px;
  cursor: pointer;
  transition: transform 0.12s ease, box-shadow 0.12s ease;
}

.color-swatch-btn:hover {
  transform: scale(1.15);
}

.color-swatch-btn.is-selected {
  box-shadow: 0 0 0 2px #ffffff, 0 0 0 3.5px #3b82f6;
}

.swatch-blue { background: #3b82f6; }
.swatch-violet { background: #8b5cf6; }
.swatch-emerald { background: #10b981; }
.swatch-amber { background: #f59e0b; }
.swatch-rose { background: #f43f5e; }
.swatch-slate { background: #64748b; }

.group-menu-divider {
  height: 1px;
  margin: 4px 4px;
  background: #f1f5f9;
}

:global(html.theme-dark .conv-group-header:hover),
:global(html.theme-dark .conv-group-header.is-menu-open) {
  background: rgba(37, 48, 68, 0.72);
}

:global(html.theme-dark .conv-group-header.has-active-child) {
  background: rgba(30, 58, 95, 0.5);
}

:global(html.theme-dark .conv-group-header.is-drop-target) {
  background: rgba(37, 99, 235, 0.22);
  border-color: #60a5fa;
}

:global(html.theme-dark .conv-group-main) {
  color: #e2e8f0;
}

:global(html.theme-dark .conv-group-name.name-blue) { color: #93c5fd; }
:global(html.theme-dark .conv-group-name.name-violet) { color: #c4b5fd; }
:global(html.theme-dark .conv-group-name.name-emerald) { color: #6ee7b7; }
:global(html.theme-dark .conv-group-name.name-amber) { color: #fcd34d; }
:global(html.theme-dark .conv-group-name.name-rose) { color: #fda4af; }
:global(html.theme-dark .conv-group-name.name-slate) { color: #cbd5e1; }

:global(html.theme-dark .conv-group-count) {
  background: rgba(148, 163, 184, 0.16);
  color: #94a3b8;
}

:global(html.theme-dark .conv-group-count.badge-blue) { background: rgba(59, 130, 246, 0.22); color: #93c5fd; }
:global(html.theme-dark .conv-group-count.badge-violet) { background: rgba(139, 92, 246, 0.22); color: #c4b5fd; }
:global(html.theme-dark .conv-group-count.badge-emerald) { background: rgba(16, 185, 129, 0.2); color: #6ee7b7; }
:global(html.theme-dark .conv-group-count.badge-amber) { background: rgba(245, 158, 11, 0.22); color: #fcd34d; }
:global(html.theme-dark .conv-group-count.badge-rose) { background: rgba(244, 63, 94, 0.22); color: #fda4af; }
:global(html.theme-dark .conv-group-count.badge-slate) { background: rgba(148, 163, 184, 0.18); color: #cbd5e1; }

:global(html.theme-dark .conv-group-btn) {
  color: #94a3b8;
}

:global(html.theme-dark .conv-group-btn:hover),
:global(html.theme-dark .conv-group-btn.is-open) {
  background: #2b3a52;
  color: #f8fafc;
}

:global(html.theme-dark .conv-group-btn.is-plus:hover) {
  color: #93c5fd;
}

:global(html.theme-dark .conv-group-rename-input) {
  border-color: #3b82f6;
  background: #0f172a;
  color: #f1f5f9;
}

:global(html.theme-dark .conv-group-popover) {
  border-color: #334155;
  background: #182234;
  box-shadow: 0 16px 36px rgba(2, 6, 23, 0.58);
}

:global(html.theme-dark .conv-group-popover .group-menu-item) {
  color: #e2e8f0;
}

:global(html.theme-dark .conv-group-popover .group-menu-item svg) {
  color: #94a3b8;
}

:global(html.theme-dark .conv-group-popover .group-menu-item:hover) {
  background: #25344d;
  color: #ffffff;
}

:global(html.theme-dark .conv-group-popover .group-menu-item:hover svg) {
  color: #93c5fd;
}

:global(html.theme-dark .conv-group-popover .group-menu-item.is-danger) {
  color: #fca5a5;
}

:global(html.theme-dark .conv-group-popover .group-menu-item.is-danger:hover) {
  background: rgba(220, 38, 38, 0.2);
  color: #fecaca;
}

:global(html.theme-dark .conv-group-popover .group-color-label) {
  color: #94a3b8;
}

:global(html.theme-dark .conv-group-popover .color-swatch-btn.is-selected) {
  box-shadow: 0 0 0 2px #182234, 0 0 0 3.5px #60a5fa;
}

:global(html.theme-dark .conv-group-popover .group-menu-divider) {
  background: #293548;
}
</style>
