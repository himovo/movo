<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useLocale } from '../../composables/i18n'
import { reasoningMessages } from '../../locales/reasoningMessages'
import ComposerReasoningPanel from './ComposerReasoningPanel.vue'
import type { ChatModelOption } from '../../api/models'
const props = defineProps<{
  level?: string
  models: ChatModelOption[]
  selectedModelId: string
  modelSelectorLabel: string
  modelLoadError?: string
  running: boolean
  blocked?: boolean
  open: boolean
}>()
const emit = defineEmits<{
  (e: 'effort', level: string): void
  (e: 'toggle'): void
  (e: 'select', modelId: string): void
}>()
const root = ref<HTMLElement | null>(null)
const { locale } = useLocale()
const policy = computed(() => props.models.find(m => m.id === props.selectedModelId)?.reasoning)
const effort = computed(() => policy.value?.labels?.[props.level || policy.value.defaultLevel] || reasoningMessages[props.level || policy.value?.defaultLevel || 'default']?.[locale.value])
const list = ref(false)
const trigger = ref<HTMLButtonElement>()
const disabled = computed(() => props.blocked || (props.running && !policy.value))
watch(() => props.open, () => { list.value = false })
watch(() => props.running, () => { if (props.open) emit('toggle') })
function escape() {
  if (!props.open) return
  emit('toggle')
  trigger.value?.focus()
}
function showModels() {
  if (props.running) return
  list.value = true
  nextTick(() => root.value?.querySelector<HTMLButtonElement>('[data-model]')?.focus())
}
defineExpose({ root })
</script>

<template>
<div ref="root" class="relative min-w-0" @keydown.esc.stop="escape">
  <button
    ref="trigger" :aria-expanded="open"
    type="button"
    class="group flex h-7 max-w-[240px] items-center gap-1 rounded-md px-1.5 text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-100"
    :class="[disabled ? 'cursor-not-allowed opacity-70' : 'cursor-pointer', { 'effort-pill': policy }]"
    :title="modelLoadError || modelSelectorLabel"
    :disabled="disabled"
    @click="emit('toggle')"
  >
    <span class="truncate text-left">{{ modelSelectorLabel }}</span>
    <span v-if="policy" class="shrink-0 text-slate-500">{{ effort }}</span>
    <svg v-else class="h-3 w-3 shrink-0 text-slate-400" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <path d="M6 12l4-4 4 4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  </button>
  <ComposerReasoningPanel v-if="open && policy && !list" :model="modelSelectorLabel" :running="running"
    :labels="policy.labels" :levels="policy.levels" :default-level="policy.defaultLevel" :level="level || ''"
    @change="emit('effort', $event)" @models="showModels" />
  <div
    v-else-if="open && !running"
    class="absolute bottom-9 right-0 z-40 w-[320px] max-w-[calc(100vw-80px)] max-h-[min(340px,50vh)] overflow-y-auto rounded-2xl border border-slate-200 bg-white py-1.5 shadow-xl shadow-slate-900/10"
  >
    <button v-if="models.length === 0" type="button" class="flex w-full items-center gap-3 px-3 py-2.5 text-left" @click="emit('select', '')">
      <span class="min-w-0 flex-1"><span class="block truncate text-sm font-medium text-slate-800">{{ modelSelectorLabel }}</span></span>
    </button>
    <button
      v-for="model in models" data-model
      :key="model.id"
      type="button"
      class="flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-slate-50"
      :class="model.id === selectedModelId ? 'bg-blue-50/80' : ''"
      @click="emit('select', model.id)"
    >
      <span class="min-w-0 flex-1">
        <span class="flex min-w-0 items-center gap-2">
          <span class="truncate text-sm font-medium text-slate-900">{{ model.displayName || model.modelName }}</span>
        </span>
        <span class="block truncate text-xs text-slate-500">{{ model.providerName }} · {{ model.modelName }}</span>
      </span>
      <svg v-if="model.id === selectedModelId" class="h-4 w-4 shrink-0 text-blue-600" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M5 10.5l3 3L15 6.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></svg>
    </button>
  </div>
</div>
</template>

<style scoped>
.effort-pill{border-radius:999px;background:#f2f3f5;color:#202937;font-size:12px;padding:0 10px;max-width:min(240px,42vw)}
.effort-pill:hover,.effort-pill[aria-expanded=true]{background:#e9edf3}
html.theme-dark .effort-pill{background:#263449;color:#f1f5f9}
html.theme-dark .effort-pill:hover,html.theme-dark .effort-pill[aria-expanded=true]{background:#334155}
html.theme-dark .effort-pill span:last-child{color:#cbd5e1}
</style>
