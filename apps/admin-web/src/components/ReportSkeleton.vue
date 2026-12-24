<script setup lang="ts">
import { NSkeleton } from 'naive-ui';
defineProps<{ label: string; metrics?: boolean }>();
</script>

<template>
  <div role="status" class="report-placeholder">
    <span>{{ label }}…</span>
    <div v-if="metrics" class="cards" aria-hidden="true">
      <n-skeleton v-for="n in 5" :key="n" height="104px" :sharp="false" />
    </div>
    <n-skeleton v-for="n in 6" :key="n" :height="n === 1 ? '36px' : '22px'" :sharp="false" />
  </div>
</template>

<style scoped>
.report-placeholder { display: grid; gap: 18px; width: 100%; height: 100%; overflow: auto; align-content: safe center; color: inherit; font-size: 13px; }
.cards { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 12px; }
</style>
