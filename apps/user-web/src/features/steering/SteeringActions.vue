<script setup lang="ts">
import { t } from '../../composables/i18n'
import { useSteering } from './context'

const context = useSteering()
const approval = defineModel<string>('approval', { required: true })
const replaces = defineModel<string[]>('replaces', { required: true })
defineProps<{ editing: boolean; busy: boolean; unknown: boolean }>()
defineEmits<{ cancel: []; check: [] }>()
</script>

<template>
  <div v-if="unknown || editing || context?.actions.value.length || context?.outputs.value.length"
    class="flex flex-wrap items-center gap-2 pb-1 text-xs text-slate-500">
    <template v-if="unknown">
      <span role="alert">{{ t('steer.unknown') }}</span>
      <button type="button" class="text-blue-600" :disabled="busy" @click="$emit('check')">{{ t('steer.check') }}</button>
    </template>
    <template v-else>
      <span v-if="editing">{{ t('steer.editing') }}</span>
      <button v-if="editing" type="button" class="text-blue-600" :disabled="busy" @click="$emit('cancel')">{{ t('steer.cancel') }}</button>
      <select v-if="!editing && context?.actions.value.length" v-model="approval" class="max-w-full" :disabled="busy" :aria-label="t('steer.approval')">
        <option value="">{{ t('steer.only') }}</option>
        <option v-for="(a, i) in context.actions.value" :key="a.id" :value="a.id">{{ t('steer.reject') }} {{ a.label || t('steer.approval') }} ({{ i + 1 }})</option>
      </select>
      <details v-if="context?.outputs.value.length" class="max-w-full">
        <summary class="cursor-pointer">{{ t('steer.replace') }} ({{ replaces.length }})</summary>
        <label v-for="(o, i) in context.outputs.value" :key="o.id" class="block break-all">
          <input v-model="replaces" type="checkbox" :value="o.id" :disabled="busy" /> {{ o.label || t('steer.output') }} ({{ i + 1 }})
        </label>
      </details>
    </template>
  </div>
</template>
