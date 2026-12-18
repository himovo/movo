<script setup lang="ts">
import { t } from '../../composables/i18n'

defineProps<{ fullscreen: boolean; zoom: number; zoomable: boolean }>()
const emit = defineEmits<{ fullscreen: []; zoom: [value: number] }>()
</script>

<template>
  <div class="file-preview-controls flex shrink-0 items-center gap-1 text-slate-600">
    <template v-if="zoomable">
      <button type="button" :disabled="zoom <= .5" :title="t('chat.filePreview.zoomOut')" :aria-label="t('chat.filePreview.zoomOut')" @click="emit('zoom', zoom - .1)">−</button>
      <button type="button" class="zoom-value" :title="t('chat.filePreview.resetZoom')" :aria-label="t('chat.filePreview.resetZoom')" @click="emit('zoom', 1)">{{ Math.round(zoom * 100) }}%</button>
      <button type="button" :disabled="zoom >= 2" :title="t('chat.filePreview.zoomIn')" :aria-label="t('chat.filePreview.zoomIn')" @click="emit('zoom', zoom + .1)">+</button>
    </template>
    <button type="button" :title="t(fullscreen ? 'chat.filePreview.exitFullscreen' : 'chat.filePreview.fullscreen')" :aria-label="t(fullscreen ? 'chat.filePreview.exitFullscreen' : 'chat.filePreview.fullscreen')" :aria-pressed="fullscreen" @click="emit('fullscreen')">
      <svg v-if="!fullscreen" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5" /></svg>
      <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M3 8h5V3m8 0v5h5M8 21v-5H3m18 0h-5v5" /></svg>
    </button>
  </div>
</template>

<style scoped>
button { display: grid; place-items: center; min-width: 32px; height: 32px; border-radius: 6px; font-size: 18px; }
button:hover:not(:disabled) { background: #e2e8f0; }
button:disabled { cursor: not-allowed; opacity: .4; }
button:focus-visible { outline: 2px solid #3b82f6; outline-offset: 2px; }
button.zoom-value { min-width: 56px; font-size: 12px; font-variant-numeric: tabular-nums; }
svg { width: 17px; height: 17px; }
:global(html.theme-dark .file-preview-controls) { background: #182131 !important; border-color: #334155; color: #e2e8f0; }
:global(html.theme-dark .file-preview-controls button:hover:not(:disabled)) { background: #253044; }
</style>
