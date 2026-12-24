<script setup lang="ts">
import { ref, watch } from 'vue'
import { t } from '../../composables/i18n'

const props = defineProps<{ text: string; filename: string; zoom: number }>()
const url = ref('')
const failed = ref(false)

// Keep untrusted markup in an image context, never in the application DOM.
watch(() => props.text, (text, _, onCleanup) => {
  failed.value = false
  const src = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }))
  url.value = src
  onCleanup(() => URL.revokeObjectURL(src))
}, { immediate: true })
</script>

<template>
  <div v-if="failed" role="status" class="grid h-full place-items-center text-sm text-slate-600">
    {{ t('chat.filePreview.failed') }}
  </div>
  <div v-else class="grid min-h-full grid-cols-1 place-items-center p-4" :style="{ width: Math.max(1, zoom) * 100 + '%' }">
    <img :key="url" :src="url" :alt="filename" class="block h-auto bg-white shadow-sm"
      :style="{ width: Math.min(1, zoom) * 100 + '%' }" @error="failed = true" />
  </div>
</template>
