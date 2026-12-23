<script setup lang="ts">
import { t } from '../../../composables/i18n'
defineProps<{ name: string }>()
defineEmits<{ remove: [] }>()
</script>

<template>
  <button type="button" class="remove-attachment" :aria-label="t('composer.removeItem', { name })"
    :title="t('composer.removeItem', { name })" @click.stop="$emit('remove')">
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="m4 4 8 8m0-8-8 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
    </svg>
  </button>
</template>

<style scoped>
.remove-attachment {
  display: grid;
  place-items: center;
  flex: none;
  width: 26px;
  height: 26px;
  border-radius: 7px;
  color: var(--folder-muted);
}
.remove-attachment:is(:hover, :focus-visible) { color: #dc4545; background: #ff63631a; }
@media (pointer: coarse) {
  .remove-attachment { width: 32px; height: 32px; }
}
</style>
