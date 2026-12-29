<script setup lang="ts">
import { computed } from 'vue'
import { t } from '../../composables/i18n'
import type { ExecutionItemV3 } from '../execution-v3/domain/model'
import { editable } from './contract'
import { useSteering } from './context'

const props = defineProps<{ item: ExecutionItemV3 }>()
const context = useSteering()
const controls = computed(() => context?.controls.value)
const canEdit = computed(() => editable(props.item, context?.target.value) && !controls.value?.busy.value)
const phase = computed(() => props.item.status === 'abandoned' ? 'unknown' : props.item.payload.phase)
</script>

<template>
  <article class="steering-row flex flex-col items-end gap-1 py-2 text-slate-800" :aria-label="t('steer.label')">
    <div v-if="item.payload.text || item.payload.attachments?.length || item.payload.references?.length"
      class="max-w-full rounded-2xl rounded-br-sm bg-blue-50 p-4 shadow-sm [overflow-wrap:anywhere]">
      <p v-if="item.payload.text" class="whitespace-pre-wrap leading-relaxed">{{ item.payload.text }}</p>
      <div v-for="(file, i) in item.payload.attachments" :key="'file'+i" class="text-sm">{{ file.filename }}</div>
      <div v-for="(name, i) in item.payload.references" :key="'ref'+i" class="text-sm">@{{ name }}</div>
    </div>
    <footer v-if="phase !== 'incorporated'" class="flex max-w-full flex-wrap items-center justify-end gap-x-2 text-xs text-slate-500">
      <span role="status" class="inline-flex items-center gap-1" :class="{ 'text-amber-700': phase === 'failed' }">
        {{ t('steer.' + phase) }}
      </span>
      <template v-if="controls && canEdit">
        <button type="button" @click="controls.edit(item)">{{ t('steer.edit') }}</button>
        <button type="button" @click="controls.withdraw(item)">{{ t('steer.withdraw') }}</button>
      </template>
      <button v-if="controls && !context?.running.value && ['discarded', 'failed'].includes(phase) && item.payload.text"
        type="button" @click="controls.recover(item)">{{ t('steer.recover') }}</button>
    </footer>
  </article>
</template>

<style scoped>
/* Size only guidance against the whole turn, outside the narrower assistant column. */
:global(.chat-turn-row:has(.steering-row)) { container: chat-turn / inline-size; }
@container chat-turn (min-width: 0px) {
  .steering-row {
    width: calc(100cqi - var(--timeline-inset));
    padding-inline-end: 1rem;
    padding-inline-start: calc(15cqi + 1rem - var(--timeline-inset));
  }
}
footer button { min-height: 24px; border-radius: 6px; }
footer button:hover, footer button:focus-visible { color: #2563eb; background: #eff6ff; }
</style>
