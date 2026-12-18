<script setup lang="ts">
import { t } from '../../composables/i18n'
defineProps<{ text?: string }>()
</script>

<template>
  <div v-if="text" class="mb-2 ml-auto max-w-[85%] whitespace-pre-wrap break-words rounded-2xl bg-blue-50 px-4 py-3 text-sm text-slate-800 line-clamp-3">{{ text }}</div>
  <div class="flex w-full items-center gap-2 rounded-t-xl border border-b-0 border-gray-200 bg-slate-50 px-4 py-3 text-sm text-slate-600" role="status" aria-live="polite">
    <span class="h-3.5 w-3.5 animate-spin rounded-full border-2 border-slate-300 border-t-blue-500" aria-hidden="true" />
    {{ t(text !== undefined ? 'code.preparing_send' : 'code.history_restoring') }}
  </div>
</template>
