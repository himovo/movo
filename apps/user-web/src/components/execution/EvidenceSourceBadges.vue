<script setup lang="ts">
import type { EvidenceSourceItem } from '../../features/execution-v3/domain/delivery'
import { t } from '../../composables/i18n'

defineProps<{ source: EvidenceSourceItem }>()
</script>

<template>
  <span class="inline-flex flex-wrap items-center gap-1 text-xs">
    <template v-for="(channel, index) in source.retrieval_channels || []" :key="channel">
      <span v-if="index" class="px-0.5 text-slate-400" aria-hidden="true">+</span>
      <span class="whitespace-nowrap rounded-md px-2 py-1" :class="channel === 'graph' ? 'bg-teal-50 text-teal-700' : channel === 'wiki' ? 'bg-violet-50 text-violet-700' : 'bg-blue-50 text-blue-700'">{{ t(`evidence.channel_${channel}`) }}</span>
    </template>
  </span>
</template>
