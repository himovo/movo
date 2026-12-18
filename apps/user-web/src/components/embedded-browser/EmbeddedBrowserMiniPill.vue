<script setup lang="ts">
import { t } from '../../composables/i18n'

defineProps<{
  title: string
  url: string
  loading: boolean
}>()

const emit = defineEmits<{
  (event: 'expand'): void
  (event: 'dismiss'): void
}>()
</script>

<template>
  <div class="eb-mini-pill">
    <button type="button" class="eb-mini-main" @click="emit('expand')">
      <span class="eb-mini-dot" :class="{ loading }" aria-hidden="true" />
      <span class="eb-mini-label">
        {{ title.trim() || url || t('embeddedBrowser.miniPillActive') }}
      </span>
    </button>
    <button
      type="button"
      class="eb-mini-dismiss"
      :aria-label="t('ui.close')"
      @click="emit('dismiss')"
    >
      &times;
    </button>
  </div>
</template>

<style scoped>
.eb-mini-pill {
  position: absolute;
  right: 16px;
  bottom: 84px;
  z-index: 25;
  display: inline-flex;
  align-items: center;
  max-width: 280px;
  border: 1px solid #cbd5e1;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.96);
  box-shadow: 0 6px 18px rgba(15, 23, 42, 0.08);
  overflow: hidden;
}
.eb-mini-main {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 6px 10px 6px 12px;
  border: 0;
  background: transparent;
  color: #1e293b;
  font-size: 12px;
  cursor: pointer;
}
.eb-mini-dot {
  width: 8px;
  height: 8px;
  flex: none;
  border-radius: 50%;
  background: #10b981;
}
.eb-mini-dot.loading {
  background: #2563eb;
}
.eb-mini-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.eb-mini-dismiss {
  padding: 6px 10px 6px 4px;
  border: 0;
  background: transparent;
  color: #64748b;
  font-size: 14px;
  cursor: pointer;
}
.eb-mini-dismiss:hover { color: #0f172a; }
</style>
