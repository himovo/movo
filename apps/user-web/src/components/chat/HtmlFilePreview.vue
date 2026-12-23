<script setup lang="ts">
import { ref, watch } from 'vue'
import { fetchChatFilePreviewText, type ChatFilePreviewState } from '../../api/chatFilePreviews'
import { t } from '../../composables/i18n'
import CodeFilePreview from './CodeFilePreview.vue'

const props = defineProps<{ state: ChatFilePreviewState; text: string; source: boolean }>()
const content = ref<string>()
const failed = ref(false)
const retry = ref(0)

// Signed render URLs belong to the iframe. Only fetch source from the API.
watch([() => props.state, () => props.source, retry], async ([state, source], previous, onCleanup) => {
  if (state !== previous[0]) content.value = undefined
  if (!source || content.value !== undefined) return
  failed.value = false
  if (!state.render_url) {
    content.value = props.text
    return
  }
  let stale = false
  onCleanup(() => { stale = true })
  try {
    if (!state.url || !state.url.startsWith('/askai-api/')) throw new Error('Missing source endpoint')
    const text = await fetchChatFilePreviewText(state.url)
    if (!stale) content.value = text
  } catch {
    if (!stale) failed.value = true
  }
}, { immediate: true })
</script>

<template>
  <iframe v-show="!source" class="block h-full w-full border-0 bg-white" :title="state.filename"
    :src="state.render_url || undefined" :srcdoc="state.render_url ? undefined : text"
    sandbox="allow-scripts" referrerpolicy="no-referrer" />
  <div v-if="source" class="h-full overflow-auto">
    <CodeFilePreview v-if="content !== undefined" :content="content" :filename="state.filename" />
    <div v-else class="flex h-full items-center justify-center gap-3 text-sm" role="status">
      <template v-if="failed">
        {{ t('chat.filePreview.failed') }}
        <button type="button" class="underline" @click="retry++">{{ t('chat.filePreview.retry') }}</button>
      </template>
      <span v-else>{{ t('chat.filePreview.loading') }}</span>
    </div>
  </div>
</template>
