<script setup lang="ts">
import { computed, ref } from 'vue'
import type { ExecutionItemV3 } from '../domain/model'
import { commandStatusLabelKey, groupToolCapability, toolActionLabelKey, toolCallSummary, toolDisplayName } from '../domain/repeatedToolCalls'
import { t } from '../../../composables/i18n'
import { localizedKnownInternalToolLabel } from '../domain/internalToolLabels'
import type { ExecutionStateV3 } from '../domain/model'
import { failureMessageKey } from '../domain/failureMessage'
import ActivityIcon from './ActivityIcon.vue'
import ToolErrorDetails from './ToolErrorDetails.vue'

const props = defineProps<{ items: ExecutionItemV3[]; statusItems: ExecutionItemV3[]; runStatus: ExecutionStateV3['runStatus'] }>()
const expanded = ref(false)
const isRunning = computed(() => props.statusItems.some(item => item.status === 'running'))
const showsProgress = computed(() => isRunning.value)
const activeTool = computed(() => [...props.items].reverse().find(item => item.status === 'running'))
const groupIconCategory = computed(() => groupToolCapability(props.items))
const explicitToolName = (item: ExecutionItemV3) => localizedKnownInternalToolLabel(item.payload?.name, toolDisplayName(item))
const localizedToolName = (item: ExecutionItemV3) => explicitToolName(item) || t(toolActionLabelKey(item))
const label = computed(() => {
  if (!activeTool.value) return showsProgress.value ? t('execution.v3.tool_group_waiting') : t(groupIconCategory.value)
  const summary = toolCallSummary(activeTool.value)
  if (summary && toolActionLabelKey(activeTool.value) === 'execution.v3.activity.run_commands') {
    return t('execution.v3.command_group_running', { summary })
  }
  const explicit = explicitToolName(activeTool.value)
  return explicit ? t('execution.v3.tool_group_running', { name: explicit }) : t(toolActionLabelKey(activeTool.value))
})

function callSummary(item: ExecutionItemV3) {
  const failure = item.status === 'failed' && failureMessageKey(String(item.payload?.error || ''))
  if (failure) return t(failure)
  return toolCallSummary(item) || t(item.status === 'running' ? 'execution.v3.processing' : 'execution.v3.tool_call_completed')
}

function syncExpanded(event: Event) {
  expanded.value = Boolean((event.currentTarget as HTMLDetailsElement).open)
}
</script>

<template>
  <details class="repeated-tool-group" :open="expanded" @toggle="syncExpanded">
    <summary :class="{ running: showsProgress }">
      <ActivityIcon :category="groupIconCategory" kind="tool" />
      <span class="repeated-tool-label" :role="showsProgress ? 'status' : undefined" :aria-label="showsProgress ? `${label}${t('execution.v3.activity_separator')}${t('execution.v3.processing')}` : undefined">{{ label }}</span>
      <svg class="repeated-tool-chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="m5 3 5 5-5 5" /></svg>
    </summary>
    <ol>
      <li v-for="item in items" :key="item.id" :class="`status-${item.status}`">
        <ActivityIcon :category="toolActionLabelKey(item)" kind="tool" />
        <span class="tool-call-name">{{ commandStatusLabelKey(item) ? t(commandStatusLabelKey(item)!) : localizedToolName(item) }}</span>
        <span class="tool-call-summary">{{ callSummary(item) }}</span>
        <ToolErrorDetails v-if="item.status === 'failed' && item.payload?.error" :error="String(item.payload.error)" />
      </li>
    </ol>
  </details>
</template>

<style scoped>
.repeated-tool-group { margin:1px 0; color:#64748b; font-size:13px; }
.repeated-tool-group summary { display:flex; min-height:32px; align-items:center; gap:8px; cursor:pointer; list-style:none; border-radius:6px; }
.repeated-tool-group summary::-webkit-details-marker { display:none; }
.repeated-tool-group summary:focus-visible { outline:2px solid #2563eb; outline-offset:2px; }
.repeated-tool-chevron { width:13px; height:13px; flex:none; fill:none; stroke:#94a3b8; stroke-width:1.8; stroke-linecap:round; stroke-linejoin:round; transition:transform .16s ease; }
.repeated-tool-group[open] .repeated-tool-chevron { transform:rotate(90deg); }
.repeated-tool-group summary.running { color:#2563eb; }
.repeated-tool-group summary.running .repeated-tool-label {
  color:transparent;
  background:linear-gradient(100deg,#2563eb 16%,#93c5fd 38%,#2563eb 60%);
  background-size:240% 100%;
  background-clip:text;
  -webkit-background-clip:text;
  animation:repeated-tool-sheen 1.7s linear infinite;
}
.repeated-tool-group ol { display:flex; flex-direction:column; gap:2px; margin:3px 0 6px 28px; padding:2px 0 2px 12px; border-left:1px solid #e2e8f0; color:#64748b; font-size:12px; line-height:18px; }
.repeated-tool-group li { display:flex; flex-wrap:wrap; align-items:center; gap:0 7px; min-height:26px; }
.repeated-tool-label { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.tool-call-name { flex:none; color:#475569; font-weight:500; white-space:nowrap; }
.tool-call-summary { min-width:0; flex:1 1 auto; overflow:hidden; color:#94a3b8; text-overflow:ellipsis; white-space:nowrap; }
.repeated-tool-group li :deep(.tool-error-details[open]) { width:100%; margin-left:25px; }
@keyframes repeated-tool-sheen { from { background-position:100% 0; } to { background-position:-140% 0; } }
@media (max-width:640px) {
  .repeated-tool-group li { gap:1px 7px; }
}
@media (prefers-reduced-motion: reduce) { .repeated-tool-chevron { transition:none; } .repeated-tool-group summary.running .repeated-tool-label { color:#2563eb; background:none; animation:none; } }
</style>
