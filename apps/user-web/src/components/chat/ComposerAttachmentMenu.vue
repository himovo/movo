<script setup lang="ts">
import { ref } from 'vue'
import { t } from '../../composables/i18n'

defineProps<{
  open: boolean
  running: boolean
  blocked?: boolean
  videoLabel?: string
  allowKnowledge?: boolean
  knowledgeQaEnabled: boolean
  knowledgeLabel: string
}>()
const emit = defineEmits<{
  (e: 'toggle'): void
  (e: 'file'): void
  (e: 'folder'): void
  (e: 'video'): void
  (e: 'knowledge'): void
}>()
const supportsFolder = typeof document !== 'undefined' && 'webkitdirectory' in document.createElement('input')
const root = ref<HTMLElement | null>(null)
defineExpose({ root })
</script>

<template>
        <div ref="root" class="relative">
          <button
            class="flex h-7 w-7 items-center justify-center rounded-md text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-100"
            :disabled="running || blocked"
            :aria-label="t('composer.addAttachment')"
            @click.stop="emit('toggle')"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <line x1="12" y1="5" x2="12" y2="19"></line>
              <line x1="5" y1="12" x2="19" y2="12"></line>
            </svg>
          </button>
          <div
            v-if="open"
            class="absolute bottom-9 left-0 min-w-[220px] w-max max-w-[calc(100vw-4rem)] z-20 overflow-hidden rounded-xl border border-gray-200 bg-white py-1 shadow-lg"
          >
            <button
              class="flex w-full items-center gap-3 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
              @click="emit('file')"
            >
              <svg xmlns="http://www.w3.org/2000/svg" class="shrink-0" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                <polyline points="14 2 14 8 20 8"></polyline>
                <line x1="16" y1="13" x2="8" y2="13"></line>
                <line x1="16" y1="17" x2="8" y2="17"></line>
                <line x1="10" y1="9" x2="8" y2="9"></line>
              </svg>
              <span class="flex flex-col items-start text-left">
                <span>{{ t('composer.uploadFile') }}</span>
                <span class="text-xs text-slate-500">{{ t('composer.fileHint') }}</span>
              </span>
            </button>
            <button
              class="flex w-full items-center gap-3 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
              v-if="supportsFolder"
              @click="emit('folder')"
            >
              <svg class="shrink-0" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round">
                <path d="M3 5a1 1 0 0 1 1-1h6l2 3h8a1 1 0 0 1 1 1v11H3z" />
              </svg>
              <span class="flex flex-col items-start text-left">
                <span>{{ t('composer.uploadFolder') }}</span>
                <span class="text-xs text-slate-500">{{ t('composer.folderHint') }}</span>
              </span>
            </button>
            <button v-if="videoLabel" class="flex w-full items-center gap-3 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50" @click="emit('video')">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="2" y="5" width="14" height="14" rx="3"/><path d="M16 10l6-4v12l-6-4z"/></svg>
              {{ videoLabel }}
            </button>
            <button
              v-if="allowKnowledge !== false"
              class="flex w-full items-center gap-3 whitespace-nowrap px-3 py-2 text-sm hover:bg-slate-50"
              :class="knowledgeQaEnabled ? 'bg-blue-50 text-blue-700' : 'text-slate-700'"
              :aria-pressed="knowledgeQaEnabled"
              @click="emit('knowledge')"
            >
              <svg xmlns="http://www.w3.org/2000/svg" class="shrink-0" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M21 15a4 4 0 0 1-4 4H8l-5 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4z"></path>
                <path d="M9 9a3 3 0 0 1 6 0c0 2-3 2-3 4"></path>
                <path d="M12 17h.01"></path>
              </svg>
              {{ knowledgeLabel }}
            </button>
          </div>
        </div>
</template>
