<script setup lang="ts">
import EmbeddedBrowserToolbarButton from '../embedded-browser/EmbeddedBrowserToolbarButton.vue'
import ChatbubblesOutline from '@vicons/ionicons5/es/ChatbubblesOutline'
import CloseOutline from '@vicons/ionicons5/es/CloseOutline'
import FolderOpenOutline from '@vicons/ionicons5/es/FolderOpenOutline'
import GitCompareOutline from '@vicons/ionicons5/es/GitCompareOutline'
import GlobeOutline from '@vicons/ionicons5/es/GlobeOutline'
import TerminalOutline from '@vicons/ionicons5/es/TerminalOutline'
import DocumentTextOutline from '@vicons/ionicons5/es/DocumentTextOutline'
import type { DesktopToolLauncherKind, DesktopToolTab } from './desktopToolTabs'
import { desktopChromeMessages } from '../../locales/desktopChromeMessages'

const props = defineProps<{
  tabs: DesktopToolTab[]
  active?: string | null
  available: DesktopToolLauncherKind[]
  locale?: 'zh' | 'en'
}>()
const emit = defineEmits<{
  (event: 'select', id: string): void
  (event: 'close', id: string): void
  (event: 'open', kind: DesktopToolLauncherKind): void
  (event: 'close-panel'): void
}>()
const copy = (key: keyof typeof desktopChromeMessages) => desktopChromeMessages[key][props.locale === 'en' ? 'en' : 'zh']
function navigate(event: KeyboardEvent, index: number): void {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || !props.tabs.length) return
  event.preventDefault()
  const target = event.key === 'Home' ? 0 : event.key === 'End' ? props.tabs.length - 1 : (index + (event.key === 'ArrowLeft' ? -1 : 1) + props.tabs.length) % props.tabs.length
  emit('select', props.tabs[target].id)
}
</script>

<template>
  <header class="tool-tab-bar">
    <div class="tool-tab-scroll" role="tablist" :aria-label="copy('workspaceTools')">
      <template v-for="(tab, index) in tabs" :key="tab.id">
      <slot v-if="tab.kind === 'browser' && $slots['browser-tabs']" name="browser-tabs" />
      <div v-else class="tool-tab" :class="{ active: active === tab.id }" @auxclick.middle.prevent="emit('close', tab.id)">
        <button type="button" role="tab" class="tool-tab-select" :aria-label="tab.title" :aria-selected="active === tab.id" :tabindex="active === tab.id ? 0 : -1" @click="emit('select', tab.id)" @keydown="navigate($event, index)">
          <GlobeOutline v-if="tab.kind === 'browser'" />
          <GitCompareOutline v-else-if="tab.kind === 'changes'" />
          <FolderOpenOutline v-else-if="tab.kind === 'files'" />
          <TerminalOutline v-else-if="tab.kind === 'terminal'" />
          <GitCompareOutline v-else-if="tab.kind === 'diff'" />
          <ChatbubblesOutline v-else-if="tab.kind === 'side'" />
          <DocumentTextOutline v-else />
          <span :title="tab.resource?.path || tab.title">{{ tab.title }}</span>
        </button>
        <button type="button" class="tab-close" :aria-label="`${copy('close')} ${tab.title}`" @click="emit('close', tab.id)"><CloseOutline /></button>
      </div>
      </template>
    </div>
    <div class="tool-tab-actions">
      <EmbeddedBrowserToolbarButton add />
      <button type="button" class="panel-close" :aria-label="copy('closeToolPanel')" @click="emit('close-panel')"><CloseOutline /></button>
    </div>
  </header>
</template>

<style scoped>
.tool-tab-bar{position:relative;display:flex;height:44px;flex:none;align-items:stretch;border-bottom:1px solid #e2e8f0;background:#f8fafc;padding-left:7px}.tool-tab-scroll{display:flex;min-width:0;flex:1;align-items:center;gap:2px;overflow-x:auto;overflow-y:hidden;scrollbar-width:none}.tool-tab-actions{position:relative;display:flex;flex:none;align-items:center;padding:0 7px 0 3px;background:#f8fafc}.tool-tab{display:flex;flex:none;min-width:104px;max-width:180px;height:32px;align-items:center;border:1px solid transparent;border-radius:8px;background:transparent;color:#64748b;font-size:12px}.tool-tab:hover{background:#eef2f7;color:#334155}.tool-tab.active{border-color:#e2e8f0;background:#fff;color:#1d4ed8}.tool-tab-select{display:flex;min-width:0;flex:1;align-items:center;gap:6px;border:0;background:transparent;padding:0 2px 0 9px;color:inherit;font:inherit;cursor:pointer}.tool-tab-select>svg{width:15px;flex:none}.tool-tab-select>span{overflow:hidden;flex:1;text-align:left;text-overflow:ellipsis;white-space:nowrap}.tab-close{display:grid;width:28px;height:28px;flex:none;place-items:center;border:0;border-radius:5px;background:transparent;color:inherit;cursor:pointer}.tab-close:hover{background:#e2e8f0;color:#0f172a}.tab-close svg{width:13px}
.panel-close{display:grid;width:36px;height:36px;place-items:center;border:0;border-radius:7px;background:transparent;color:#64748b;cursor:pointer;margin-left:2px}
.panel-close:hover{background:#e2e8f0;color:#0f172a}
.panel-close svg{width:17px}
@media(max-width:620px){.tool-tab{min-width:44px;width:44px}.tool-tab-select{justify-content:center;padding:0}.tool-tab-select>span,.tab-close{display:none}}
</style>
