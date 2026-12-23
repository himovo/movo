<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { t } from '../../composables/i18n'
import { hasFileDrag } from './composerFileDrop'

const props = defineProps<{
  composer: { canDropFiles: boolean; dropFiles: (data: DataTransfer) => Promise<void> } | null
}>()

const dragging = ref(false)
let lastTarget: EventTarget | null = null
let expiry: number | undefined

function reset() {
  window.clearTimeout(expiry)
  lastTarget = null
  dragging.value = false
}

watch(() => props.composer?.canDropFiles, reset)
onBeforeUnmount(reset)

function dragOver(event: DragEvent) {
  if (!hasFileDrag(event.dataTransfer)) return
  // Suppress browser navigation even when this pane is read-only or busy.
  event.preventDefault()
  lastTarget = event.target
  dragging.value = !!props.composer?.canDropFiles
  event.dataTransfer.dropEffect = dragging.value ? 'copy' : 'none'
  // External drags may stop without a final dragleave or dragend on this page.
  window.clearTimeout(expiry)
  if (dragging.value) expiry = window.setTimeout(reset, 1800)
}

function dragLeave(event: DragEvent) {
  // Entering a child sends dragenter before dragleave on the previous child.
  if (event.target === lastTarget) reset()
}

function drop(event: DragEvent) {
  reset()
  if (!hasFileDrag(event.dataTransfer)) return
  event.preventDefault()
  event.stopPropagation()
  if (props.composer?.canDropFiles) void props.composer.dropFiles(event.dataTransfer)
}
</script>

<template>
  <div
    @dragenter.capture="dragOver"
    @dragover.capture="dragOver"
    @dragleave.capture="dragLeave"
    @drop.capture="drop"
    @dragend.capture="reset"
  >
    <slot />
    <div v-if="dragging" class="chat-drop-overlay" role="status">
      <div class="drop-hint">
        <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M12 15V3m-5 5 5-5 5 5M4 14v4a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3v-4" />
        </svg>
        <strong>{{ t('composer.dropHere') }}</strong>
        <span>{{ t('composer.dropDraft') }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.chat-drop-overlay {
  pointer-events: none;
  position: absolute;
  inset: 10px;
  z-index: 60;
  display: grid;
  place-items: center;
  border: 2px dashed #6998f7;
  border-radius: 18px;
  background: rgb(239 246 255 / 84%);
  backdrop-filter: blur(3px);
  color: #20304d;
}
.drop-hint { display: grid; justify-items: center; gap: 5px; padding: 18px; text-align: center; }
.drop-hint svg { color: #2865df; margin-bottom: 7px; }
.drop-hint strong { font-size: 17px; font-weight: 600; }
.drop-hint span { font-size: 13px; color: #526682; }
html.theme-dark .chat-drop-overlay { background: rgb(17 32 55 / 86%); color: #eef4ff; }
html.theme-dark .drop-hint span { color: #b1c3dd; }
html.theme-dark .drop-hint svg { color: #92baff; }
</style>
