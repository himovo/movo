<script setup lang="ts">
import { computed, ref } from 'vue'
import { useMessage } from 'naive-ui'
import { safeAssistantSvg } from '../../utils/assistantSvg'
import { saveBlobDownload } from '../../utils/desktopResources'
import { t } from '../../composables/i18n'
const message = useMessage()
const props = defineProps<{ source: string }>()
const sourceVisible = ref(false)
const image = computed(() => safeAssistantSvg(props.source))
async function download() {
  try {
    if (image.value) await saveBlobDownload(new Blob([image.value.source], { type: 'image/svg+xml' }), 'diagram.svg')
  } catch { message.error(t('chat.image_preview.download_failed')) }
}
</script>
<template>
  <figure v-if="image" class="assistant-svg-block">
    <div class="assistant-svg-preview">
    <img :src="image.url" :alt="image.title || t('chat.svg.diagram')" role="button" tabindex="0" :title="t('chat.svg.enlarge')" />
    <div class="assistant-svg-actions">
      <button type="button" :aria-expanded="sourceVisible" @click.stop="sourceVisible = !sourceVisible">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 7-5 5 5 5m8-10 5 5-5 5m-3-13-2 16" /></svg>
        {{ t(sourceVisible ? 'chat.svg.hide_source' : 'chat.svg.source') }}
      </button>
      <button type="button" @click.stop="download">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-4-4 4 4 4-4M5 17v3h14v-3" /></svg>
        {{ t('chat.svg.download') }}
      </button>
    </div>
    </div>
    <div v-if="sourceVisible" class="assistant-svg-source assistant-code-block"><pre><code>{{ source }}</code></pre></div>
  </figure>
  <pre v-else class="assistant-code-block"><code>{{ source }}</code></pre>
</template>
<style scoped>
.assistant-svg-block { width: 100%; max-width: 100%; margin: 16px 0; min-width: 0; }
.assistant-svg-preview > img { display: block; max-width: 100%; height: auto; max-height: 400px; object-fit: contain; cursor: zoom-in; border-radius: 8px; margin: 0; }
.assistant-svg-preview { display: flex; flex-direction: column; width: fit-content; max-width: 100%; }
.assistant-svg-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 4px; margin-top: 6px; }
.assistant-svg-actions button { display: inline-flex; align-items: center; gap: 5px; min-height: 30px; padding: 4px 8px; border: 0; border-radius: 6px; background: transparent; color: #64748b; font: inherit; font-size: 12px; line-height: 20px; white-space: nowrap; cursor: pointer; }
.assistant-svg-actions button:hover { background: #f1f5f9; color: #2563eb; }
.assistant-svg-actions svg { width: 15px; height: 15px; flex: none; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
.assistant-svg-source { width: 100%; min-width: 0; margin-top: 8px; }
.assistant-svg-source pre { overflow: auto; max-height: 320px; margin: 0; padding: 12px; white-space: pre; }
.assistant-svg-preview > img:focus-visible, .assistant-svg-actions button:focus-visible { outline: 2px solid #2563eb; outline-offset: 3px; }
:global(html.theme-dark) .assistant-svg-actions button { color: #94a3b8; }
:global(html.theme-dark) .assistant-svg-actions button:hover { background: #1e293b; color: #93c5fd; }
</style>
