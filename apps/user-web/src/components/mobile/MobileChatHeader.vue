<script setup lang="ts">
import { displayName } from '../../product/displayName'
import { t } from '../../composables/i18n'

defineProps<{
  title: string
}>()

const emit = defineEmits<{
  (event: 'open-drawer'): void
  (event: 'new-chat'): void
}>()
</script>

<template>
  <header class="mobile-chat-header flex shrink-0 items-center justify-between gap-2 border-b border-slate-200/85 bg-white/95 px-2.5 backdrop-blur-sm">
    <button
      type="button"
      class="mobile-header-icon-btn flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-slate-700 transition-colors active:bg-slate-100"
      :aria-label="t('app.sidebar.history')"
      @click="emit('open-drawer')"
    >
      <svg viewBox="0 0 24 24" class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <line x1="4" y1="6" x2="20" y2="6" />
        <line x1="4" y1="12" x2="20" y2="12" />
        <line x1="4" y1="18" x2="20" y2="18" />
      </svg>
    </button>

    <div class="min-w-0 flex-1 text-center">
      <span class="block truncate text-[15px] font-semibold text-slate-900">
        {{ title || displayName }}
      </span>
    </div>

    <button
      type="button"
      class="mobile-header-icon-btn flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-slate-700 transition-colors active:bg-slate-100"
      :aria-label="t('app.sidebar.new_chat')"
      @click="emit('new-chat')"
    >
      <svg viewBox="0 0 24 24" class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M12 5v14M5 12h14" />
      </svg>
    </button>
  </header>
</template>

<style scoped>
.mobile-chat-header {
  min-height: calc(48px + env(safe-area-inset-top, 0px));
  padding-top: env(safe-area-inset-top, 0px);
}
</style>
