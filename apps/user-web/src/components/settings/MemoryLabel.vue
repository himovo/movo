<script setup lang="ts">
import { BriefcaseOutline, DocumentTextOutline, PeopleOutline, PersonOutline, TrashOutline } from '@vicons/ionicons5'

const icons = {
  personal: PersonOutline,
  summary: DocumentTextOutline,
  clear: TrashOutline,
  work: BriefcaseOutline,
  shared: PeopleOutline,
}
defineProps<{ kind: keyof typeof icons }>()
</script>

<template>
  <strong class="memory-label">
    <component :is="icons[kind]" class="memory-symbol" aria-hidden="true" />
    <slot />
  </strong>
</template>

<style scoped>
.memory-label { display: flex; align-items: center; gap: 8px; }
.memory-symbol { flex: none; width: 18px; height: 18px; color: var(--primary-color, #376aff); }
</style>
