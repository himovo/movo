<script setup lang="ts">
defineProps<{
  label: string
  expanded: boolean
  icon: 'pin' | 'chat' | 'shared' | 'settings' | 'folder' | 'archive'
  count?: number
  unread?: number
  unreadLabel?: string
  inset?: boolean
}>()

const emit = defineEmits<{ toggle: [] }>()
</script>

<template>
  <div class="sidebar-section-header" :class="{ 'is-inset': inset }">
    <button
      type="button"
      class="sidebar-section-button"
      :class="{ 'is-shared': icon === 'shared' }"
      :aria-expanded="expanded"
      @click="emit('toggle')"
    >
      <svg
        class="section-chevron"
        :class="{ expanded }"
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
      <svg
        class="section-icon"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <template v-if="icon === 'pin'">
          <path d="M9 3h6l-1 6 3 3v2H7v-2l3-3-1-6Z" />
          <path d="M12 14v7" />
        </template>
        <path v-else-if="icon === 'chat'" d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
        <path v-else-if="icon === 'folder'" d="M3 7.5A2 2 0 0 1 5 5.5h4.2a2 2 0 0 1 1.4.58l1.22 1.22a1.5 1.5 0 0 0 1.06.44H19a2 2 0 0 1 2 2v8.26a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7.5Z" />
        <path v-else-if="icon === 'archive'" d="M3 4h18v5H3zM5 9v11h14V9M10 13h4" />
        <template v-else-if="icon === 'shared'">
          <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
          <circle cx="9" cy="7" r="4" />
          <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
          <path d="M16 3.13a4 4 0 0 1 0 7.75" />
        </template>
        <template v-else>
          <rect x="3" y="3" width="7" height="7" rx="1.5" />
          <rect x="14" y="3" width="7" height="7" rx="1.5" />
          <rect x="3" y="14" width="7" height="7" rx="1.5" />
          <rect x="14" y="14" width="7" height="7" rx="1.5" />
        </template>
      </svg>
      <span class="section-label">{{ label }}</span>
      <span
        v-if="unread && unread > 0"
        class="section-unread"
        :aria-label="unreadLabel"
        :title="unreadLabel"
      >
        {{ unread > 99 ? '99+' : unread }}
      </span>
      <span v-else-if="typeof count === 'number' && count > 0 && !expanded" class="section-count">
        {{ count }}
      </span>
    </button>
    <div v-if="$slots.actions" class="sidebar-section-actions">
      <slot name="actions" />
    </div>
  </div>
</template>

<style scoped>
.sidebar-section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  min-height: 28px;
  margin: 2px 0;
}

.sidebar-section-header.is-inset {
  margin-left: 10px;
  margin-right: 10px;
}

.sidebar-section-button {
  display: flex;
  min-width: 0;
  flex: 1;
  min-height: 28px;
  align-items: center;
  gap: 5px;
  padding: 3px 6px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: #64748b;
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: 0.02em;
  text-align: left;
  cursor: pointer;
  transition: color 0.15s ease, background-color 0.15s ease;
}

.sidebar-section-button:hover {
  color: #1e293b;
  background: rgba(226, 232, 240, 0.45);
}

.sidebar-section-button:focus-visible {
  outline: 2px solid #3b82f6;
  outline-offset: -2px;
}

.section-chevron {
  width: 12px;
  height: 12px;
  flex: none;
  color: #94a3b8;
  transition: transform 0.16s ease, color 0.16s ease;
}

.section-chevron.expanded {
  transform: rotate(90deg);
}

.sidebar-section-button:hover .section-chevron {
  color: #475569;
}

.section-icon {
  width: 13.5px;
  height: 13.5px;
  flex: none;
  opacity: 0.85;
}

.section-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.section-unread {
  flex: none;
  min-width: 17px;
  padding: 0 5px;
  border-radius: 999px;
  background: #2563eb;
  color: #ffffff;
  font-size: 10px;
  font-weight: 700;
  line-height: 16px;
  text-align: center;
}

.section-count {
  flex: none;
  min-width: 16px;
  padding: 0 5px;
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.16);
  color: #64748b;
  font-size: 10px;
  font-weight: 500;
  line-height: 16px;
  text-align: center;
}

.sidebar-section-actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 2px;
}

:global(html.theme-dark .sidebar-section-button) {
  color: #94a3b8;
}

:global(html.theme-dark .sidebar-section-button:hover) {
  color: #e2e8f0;
  background: rgba(37, 48, 68, 0.65);
}

:global(html.theme-dark .sidebar-section-button:hover .section-chevron) {
  color: #cbd5e1;
}

:global(html.theme-dark .sidebar-section-button .section-unread) {
  background: #3b82f6;
  color: #ffffff;
}

:global(html.theme-dark .sidebar-section-button .section-count) {
  background: rgba(148, 163, 184, 0.16);
  color: #94a3b8;
}
</style>
