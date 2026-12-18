<script setup lang="ts">
import { ref, watch } from 'vue'
import { t } from '../../../composables/i18n'
import { copyTextToClipboard } from '../../../utils/copyTextToClipboard'
import DiagramToolbar from './DiagramToolbar.vue'
import { useDiagramRenderer } from './useDiagramRenderer'
import { useDiagramFullscreen } from './useDiagramFullscreen'
import type { DiagramKind } from './types'
import './diagram.css'

const props = withDefaults(defineProps<{ source: string; kind: DiagramKind; pending?: boolean }>(), { pending: false })
const root = ref<HTMLElement | null>(null)
const target = ref<HTMLElement | null>(null)
const showSource = ref(false)
const { overlay, fullscreen, toggleFullscreen } = useDiagramFullscreen(root)
const actionError = ref(false)
const copied = ref(false)
const { loading, failed, handle, retry } = useDiagramRenderer(props, target)
watch(() => props.source, () => { copied.value = false; actionError.value = false })
async function download() {
  if (!handle.value) return
  actionError.value = false
  try {
    const image = await handle.value.image()
    const link = document.createElement('a')
    link.href = image.url
    link.download = `${props.kind}-diagram.${image.extension}`
    link.click()
    if (image.url.startsWith('blob:')) setTimeout(() => URL.revokeObjectURL(image.url), 1000)
  } catch { actionError.value = true }
}
async function copy() {
  try { await copyTextToClipboard(props.source); copied.value = true } catch { actionError.value = true }
}
</script>
<template>
  <Teleport to="body" :disabled="!overlay">
  <section ref="root" class="assistant-diagram" :class="{ 'is-fullscreen': fullscreen, 'is-overlay': overlay }" :role="fullscreen ? 'dialog' : 'region'" :aria-modal="fullscreen || undefined" :aria-label="t('diagram.label')">
    <DiagramToolbar :kind="kind" :ready="!!handle && !pending" :fullscreen="fullscreen" :source-visible="showSource" @fullscreen="toggleFullscreen" @download="download" @source="showSource = !showSource" />
    <div class="diagram-body" :aria-busy="loading || pending">
      <div ref="target" class="diagram-target" :class="{ 'is-mermaid': kind === 'mermaid' }" />
      <p v-if="pending || loading" class="diagram-status" role="status">{{ t(pending ? 'diagram.generating' : 'diagram.loading') }}</p>
      <div v-else-if="failed" class="diagram-status" role="alert">
        <p>{{ t('diagram.failed') }}</p>
        <button type="button" @click="retry">{{ t('diagram.retry') }}</button>
      </div>
    </div>
    <p v-if="actionError" class="diagram-action-error" role="alert">{{ t('diagram.actionFailed') }}</p>
    <div v-if="showSource || failed" class="diagram-source">
      <button type="button" @click="copy">{{ t(copied ? 'diagram.copied' : 'diagram.copy') }}</button>
      <pre><code>{{ source }}</code></pre>
    </div>
  </section>
  </Teleport>
</template>
