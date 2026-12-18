<script setup lang="ts">
import { t } from '../../../composables/i18n'
defineProps<{ kind: string; ready: boolean; fullscreen: boolean; sourceVisible: boolean }>()
const emit = defineEmits<{ fullscreen: []; download: []; source: [] }>()
</script>
<template>
  <header class="diagram-toolbar">
    <span class="diagram-kind">{{ kind === 'chart' ? 'Chart.js' : kind === 'echarts' ? 'ECharts' : 'Mermaid' }}</span>
    <button type="button" :aria-pressed="sourceVisible" @click="emit('source')">{{ t(sourceVisible ? 'diagram.hideSource' : 'diagram.source') }}</button>
    <button type="button" :disabled="!ready" @click="emit('download')">{{ t('diagram.download') }}</button>
    <button data-diagram-fullscreen type="button" :aria-pressed="fullscreen" @click="emit('fullscreen')">{{ t(fullscreen ? 'diagram.exitFullscreen' : 'diagram.fullscreen') }}</button>
  </header>
</template>
<style scoped>
.diagram-toolbar { display:flex; align-items:center; gap:4px; padding:5px 8px; border-bottom:1px solid var(--diagram-border); font:12px/1.4 system-ui,sans-serif; }
.diagram-kind { flex:1; color:var(--diagram-muted); }
button { padding:5px 7px; border-radius:5px; color:var(--diagram-ink); }
button:hover:not(:disabled) { background:var(--diagram-hover); }
button:focus-visible { outline:2px solid #60a5fa; outline-offset:1px; }
button:disabled { opacity:.4; cursor:not-allowed; }
</style>
