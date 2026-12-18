<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useLocale } from '../../composables/i18n'
import { reasoningMessages } from '../../locales/reasoningMessages'

const props = defineProps<{ model: string; running: boolean; labels?: Record<string, string>; levels: string[]; defaultLevel: string; level: string }>()
const emit = defineEmits<{ (e: 'change', value: string): void; (e: 'models'): void }>()
const { locale } = useLocale()
const copy = (key: string) => reasoningMessages[key || 'default']?.[locale.value] || key
const steps = computed(() => props.defaultLevel ? props.levels : ['', ...props.levels])
const current = computed(() => props.level || props.defaultLevel)
const slider = ref<HTMLInputElement>()
onMounted(() => slider.value?.focus({ preventScroll: true }))
function change(event: Event) {
  emit('change', steps.value[(event.target as HTMLInputElement).valueAsNumber])
}
</script>

<template>
  <div class="effort-panel" role="group" :aria-label="copy('effort')">
    <div class="effort-header">
      <button type="button" :title="copy('light')" :aria-label="copy('light')" @click="emit('change', levels.find(v => !['off', 'none'].includes(v)) || levels[0])">
        <svg viewBox="0 0 24 24"><path d="M13 2 4 14h7l-1 8 10-13h-8z"/></svg>
      </button>
      <div class="effort-center">
        <strong aria-live="polite">{{ labels?.[current] || copy(current) }}</strong>
        <button type="button" class="model-link" :disabled="running" :title="copy('switchModel')" @click="emit('models')">
          <span>{{ model }}</span><svg v-if="!running" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>
        </button>
      </div>
      <button type="button" :title="copy('reset')" :aria-label="copy('reset')" @click="emit('change', '')">
        <svg viewBox="0 0 24 24"><path d="M3 4v6h6M3 10a9 9 0 1 1 1 7"/></svg>
      </button>
    </div>
    <div class="effort-track">
      <div aria-hidden="true"><i v-for="step in steps" :key="step" /></div>
      <input ref="slider" type="range" min="0" :max="steps.length - 1" step="1"
        :value="steps.indexOf(current)" :aria-label="copy('effort')" :aria-valuetext="labels?.[current] || copy(current)" @input="change" />
    </div>
  </div>
</template>

<style scoped>
.effort-panel{position:absolute;right:0;bottom:calc(100% + 8px);z-index:40;width:min(264px,calc(100vw - 80px));padding:7px 11px 5px;background:white;border:1px solid #dee1e6;border-radius:18px;box-shadow:0 9px 26px #0f172a12,0 2px 6px #0f172a06}
.effort-header{display:grid;grid-template-columns:44px minmax(0,1fr) 44px;align-items:start;margin:0 -8px;text-align:center}
.effort-center{padding-top:4px;color:#1555ab;font-size:14px;line-height:20px}
button{display:flex;align-items:center;justify-content:center;width:44px;height:44px;color:#68717f;border-radius:12px}
button:hover{background:#f4f6fa;color:#1555ab}
button:focus-visible{outline:2px solid #2563eb}
svg{width:17px;height:17px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round;flex:none}
.model-link{width:100%;height:24px;gap:2px;font-size:13px;color:#555f70}
.model-link span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.model-link svg{width:12px;height:12px}
.effort-track{position:relative;height:44px;display:flex;align-items:center}
.effort-track div{display:flex;align-items:center;justify-content:space-between;width:100%;height:25px;padding:0 12px;background:#e9e9ec;border-radius:20px;box-shadow:inset 0 0 0 1px #00000009}
i{width:4px;height:4px;border-radius:50%;background:#979eaa}
input{position:absolute;inset:0;width:100%;height:100%;margin:0;appearance:none;background:transparent;cursor:pointer;outline:none}
input::-webkit-slider-thumb{appearance:none;width:28px;height:28px;background:white;border:1px solid #e1e3e8;border-radius:50%;box-shadow:0 1px 4px #0002}
input::-moz-range-thumb{width:26px;height:26px;background:white;border:1px solid #e1e3e8;border-radius:50%;box-shadow:0 1px 4px #0002}
input:focus-visible{outline:2px solid #2563eb;outline-offset:-5px;border-radius:22px}
html.theme-dark .effort-panel{background:#1e293b;border-color:#475569;box-shadow:0 8px 24px #0004}
html.theme-dark .effort-center{color:#93c5fd}
html.theme-dark button{color:#cbd5e1}
html.theme-dark button:hover{background:#334155}
html.theme-dark .effort-track div{background:#475569}
html.theme-dark i{background:#cbd5e1}
</style>
