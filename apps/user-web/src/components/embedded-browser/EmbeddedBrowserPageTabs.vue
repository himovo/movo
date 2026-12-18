<script setup lang="ts">
import CloseOutline from '@vicons/ionicons5/es/CloseOutline'
import type { NativeBrowserTabSummary } from '../../platform'
import { t } from '../../composables/i18n'

const props = defineProps<{
  tabs: NativeBrowserTabSummary[]
}>()

const emit = defineEmits<{
  (event: 'select', tabId: string): void
  (event: 'close', tabId: string): void
}>()

function navigate(event: KeyboardEvent, index: number): void {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || !props.tabs.length) return
  event.preventDefault()
  const target = event.key === 'Home' ? 0 : event.key === 'End' ? props.tabs.length - 1
    : (index + (event.key === 'ArrowLeft' ? -1 : 1) + props.tabs.length) % props.tabs.length
  emit('select', props.tabs[target].id)
}

function tabLabel(tab: NativeBrowserTabSummary): string {
  const title = tab.title.trim()
  if (title && title !== 'about:blank') return title
  if (tab.url && tab.url !== 'about:blank') {
    try {
      return new URL(tab.url).hostname || tab.url
    } catch {
      return tab.url
    }
  }
  return t('embeddedBrowser.tabUntitled')
}
</script>

<template>
  <div class="eb-page-tabs">
    <div v-for="(tab, index) in tabs" :key="tab.id" class="eb-page-tab" :class="{ active: tab.active }" @auxclick.middle.prevent="emit('close', tab.id)">
      <button type="button" role="tab" class="eb-page-select" :aria-selected="tab.active" :tabindex="tab.active ? 0 : -1" :title="tab.url" @click="emit('select', tab.id)" @keydown="navigate($event, index)">
        <span v-if="tab.loading" class="eb-page-spinner" aria-hidden="true" />
        <svg v-else width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/></svg>
        <span class="eb-page-title">{{ tabLabel(tab) }}</span>
      </button>
      <button type="button" class="eb-page-close" :aria-label="`${t('embeddedBrowser.closeTab')} ${tabLabel(tab)}`" @click="emit('close', tab.id)"><CloseOutline /></button>
    </div>
  </div>
</template>

<style scoped>
.eb-page-tabs{display:flex;align-items:center;gap:6px;flex:none;height:32px;padding:0 5px}
.eb-page-tab{display:flex;align-items:center;width:190px;height:32px;border-radius:8px;background:transparent;color:#64748b}
.eb-page-tab:hover{background:#eef2f7}
.eb-page-tab.active{background:#eef0f3;color:#0f172a}
.eb-page-select{display:flex;align-items:center;gap:7px;flex:1;min-width:0;height:100%;border:0;padding:0 4px 0 10px;background:transparent;color:inherit;font:inherit;font-size:12px;cursor:pointer}
.eb-page-select svg{flex:none;color:#2563eb}
.eb-page-title{overflow:hidden;white-space:nowrap;text-overflow:ellipsis;text-align:left}
.eb-page-close{display:grid;place-items:center;flex:none;width:28px;height:28px;border:0;border-radius:5px;background:transparent;color:inherit;cursor:pointer}
.eb-page-close svg{width:13px}
.eb-page-close:hover{background:#e2e8f0;color:#0f172a}
.eb-page-select:focus-visible,.eb-page-close:focus-visible{outline:2px solid #3b82f6;outline-offset:1px}
.eb-page-spinner{width:14px;height:14px;flex:none;border:2px solid #cbd5e1;border-top-color:#2563eb;border-radius:50%;animation:eb-spin .8s linear infinite}
@keyframes eb-spin{to{transform:rotate(360deg)}}
@media(prefers-reduced-motion:reduce){.eb-page-spinner{animation:none}}
</style>
