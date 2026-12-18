<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import AddOutline from '@vicons/ionicons5/es/AddOutline'
import ChatbubblesOutline from '@vicons/ionicons5/es/ChatbubblesOutline'
import FolderOpenOutline from '@vicons/ionicons5/es/FolderOpenOutline'
import GitCompareOutline from '@vicons/ionicons5/es/GitCompareOutline'
import GlobeOutline from '@vicons/ionicons5/es/GlobeOutline'
import TerminalOutline from '@vicons/ionicons5/es/TerminalOutline'
import { workspaceLauncher } from '../../composables/desktop/useWorkspaceLauncher'
import { desktopChromeMessages } from '../../locales/desktopChromeMessages'
import { useLocale } from '../../composables/i18n'

const props = defineProps<{ add?: boolean; active?: boolean }>()
const launcher = inject(workspaceLauncher)
const { locale } = useLocale()
const copy = (key: keyof typeof desktopChromeMessages) => desktopChromeMessages[key][locale.value === 'en' ? 'en' : 'zh']
const icon = { side: ChatbubblesOutline, changes: GitCompareOutline, files: FolderOpenOutline, terminal: TerminalOutline, browser: GlobeOutline }
const button = ref<HTMLButtonElement>()
const popup = ref<HTMLElement>()
const position = ref({top: '0px', right: '0px'})
const expanded = computed(() => !!button.value && launcher?.trigger.value === button.value)
const label = computed(() => copy(props.add ? 'newToolTab' : 'openSidebarTools'))
function toggle() {
  if (!launcher || !button.value) return
  if (expanded.value) return launcher.dismiss()
  const rect = button.value.getBoundingClientRect()
  position.value = {top: rect.bottom + 8 + 'px', right: Math.max(10, innerWidth - rect.right) + 'px'}
  launcher.trigger.value = button.value
  nextTick(() => popup.value?.querySelector('button')?.focus({preventScroll:true}))
}
watch(expanded, (open, _, cleanup) => {
  if (!open || !launcher) return
  const outside = (e: PointerEvent) => {
    if (!popup.value?.contains(e.target as Node) && !button.value?.contains(e.target as Node)) launcher.dismiss()
  }
  function key(e: KeyboardEvent) {
    if (e.key !== 'Escape' || e.isComposing) return
    e.preventDefault()
    e.stopImmediatePropagation()
    launcher?.dismiss()
    button.value?.focus()
  }
  document.addEventListener('pointerdown', outside, true)
  window.addEventListener('keydown', key, true)
  window.addEventListener('resize', launcher.dismiss)
  cleanup(() => {
    document.removeEventListener('pointerdown', outside, true)
    window.removeEventListener('keydown', key, true)
    window.removeEventListener('resize', launcher.dismiss)
  })
})
watch(button, (_, previous) => {
  if (previous && launcher?.trigger.value === previous) launcher.dismiss()
})
onBeforeUnmount(() => { if (expanded.value) launcher?.dismiss() })
</script>

<template>
  <button v-if="launcher?.choices.value.length" ref="button" type="button" class="workspace-launch"
    :class="{ active: expanded || active, 'new-tab': add }" :title="label" :aria-label="label"
    :aria-expanded="expanded" :disabled="launcher.busy.value" @click="toggle">
    <AddOutline v-if="add" />
    <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
      <rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M15 4v16"/>
    </svg>
  </button>
  <Teleport to="body">
    <div v-if="expanded && launcher" ref="popup" class="workspace-launcher" :style="position" role="group" :aria-label="label"
      @focusout="e => { if (e.relatedTarget && e.relatedTarget !== button && !popup?.contains(e.relatedTarget as Node)) launcher?.dismiss() }">
      <strong role="status">{{ copy(launcher.busy.value ? 'creatingSide' : 'openTools') }}</strong>
      <div class="options">
        <button v-for="kind in launcher.choices.value" :key="kind" type="button" :data-tool="kind"
          :disabled="launcher.busy.value || (kind === 'side' && launcher.fork.value?.busy.value)" @click="launcher.choose(kind)">
          <component :is="icon[kind]" />
          {{ copy(kind === 'browser' ? 'page' : kind) }}
        </button>
      </div>
    </div>
  </Teleport>
</template>
<style scoped>
.workspace-launch { display:grid;place-items:center;width:34px;height:34px;border:0;border-radius:8px;color:#53647d;background:transparent;cursor:pointer;-webkit-app-region:no-drag }
.workspace-launch.active,.workspace-launch:hover { color:#245bea;background:#eaf1ff }
.workspace-launch svg { width:19px;height:19px }
.workspace-launcher { position:fixed;z-index:3200;padding:14px;border-radius:16px;background:#fff;color:#202c40;border:1px solid #dfe6ef;box-shadow:0 12px 40px #1528461c,0 2px 6px #1528460a;max-width:calc(100vw - 20px);-webkit-app-region:no-drag }
strong { display:block;font-size:12px;font-weight:500;color:#64748b;margin:0 2px 10px }
.options { display:flex;gap:8px;flex-wrap:wrap }
.options button { display:grid;align-content:center;justify-items:start;gap:8px;border:0;border-radius:11px;background:#f3f5f8;color:inherit;font-size:13px;font-weight:500;min-width:96px;min-height:76px;padding:12px 15px;cursor:pointer }
.options button:disabled { opacity:.5;cursor:wait }
.options svg { width:19px;height:19px }
:global(html.theme-dark .workspace-launcher) { background:#182234;color:#e3ebf6;border-color:#364357 }
:global(html.theme-dark .workspace-launcher strong),:global(html.theme-dark .workspace-launch) { color:#a9bbd4 }
:global(html.theme-dark .workspace-launcher .options button) { background:#253349 }
.options button:hover,.options button:focus-visible { color:#245bea;background:#eaf1ff;box-shadow:inset 0 0 0 1px #c9dbff }
:global(html.theme-dark .workspace-launcher .options button:hover) { background:#294778;color:#dce9ff }
button:focus-visible { outline:2px solid #729bff;outline-offset:2px }
</style>
