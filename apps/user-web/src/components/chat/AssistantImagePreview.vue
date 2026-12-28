<script setup lang="ts">
import { computed, inject, ref, watch } from 'vue'
import EyeOutline from '@vicons/ionicons5/es/EyeOutline'
import { t } from '../../composables/i18n'
import MediaPreview from './MediaPreview.vue'
import ImageEditPanel from './ImageEditPanel.vue'
import { imageEditingKey, type ImageEditingContext } from './imageEditingContext'
import type { DocumentInfo } from './types'

interface ImageRevision {
  src: string
  objectPath?: string
}

const props = defineProps<{
  src: string
  alt: string
  editContext?: ImageEditingContext
  objectPath?: string
}>()

const emit = defineEmits<{ (event: 'close'): void }>()
const inheritedContext = inject(imageEditingKey, undefined)

const revisions = ref<ImageRevision[]>([{ src: props.src, objectPath: props.objectPath }])
const activeIndex = ref(0)
const comparingOriginal = ref(false)
const panelBusy = ref(false)

watch(
  () => props.src,
  (value) => {
    revisions.value = [{ src: value, objectPath: props.objectPath }]
    activeIndex.value = 0
    comparingOriginal.value = false
  },
)

const activeRevision = computed(() => {
  if (comparingOriginal.value) return revisions.value[0]!
  return revisions.value[activeIndex.value] || revisions.value[0]!
})

const currentSrc = computed(() => activeRevision.value.src)
const currentPath = computed(() => activeRevision.value.objectPath)

const editing = computed(() => {
  const context = props.editContext || inheritedContext?.value
  return context?.canEditImage(currentSrc.value, currentPath.value) ? context : undefined
})

function onEdited(document: DocumentInfo) {
  const nextSrc = document.signed_url || document.url
  revisions.value = [...revisions.value, { src: nextSrc, objectPath: document.object_path }]
  activeIndex.value = revisions.value.length - 1
  comparingOriginal.value = false
}

function stopCompare() {
  comparingOriginal.value = false
}
</script>

<template>
  <MediaPreview
    :src="currentSrc"
    :alt="alt"
    :title="t(editing ? 'imageEdit.title' : 'chat.image_preview.title')"
    :busy="panelBusy"
    :busy-text="t('imageEdit.working')"
    @close="emit('close')"
  >
    <template v-if="revisions.length > 1" #header-extra>
      <div class="revision-bar">
        <div class="revision-pills" role="tablist">
          <button
            v-for="(rev, idx) in revisions"
            :key="`${idx}:${rev.src}`"
            type="button"
            class="rev-pill"
            :class="{ 'is-active': !comparingOriginal && activeIndex === idx }"
            :disabled="panelBusy"
            @click="activeIndex = idx"
          >
            {{ idx === 0 ? t('imageEdit.original') : `V${idx}` }}
          </button>
        </div>

        <button
          v-if="activeIndex > 0"
          type="button"
          class="compare-hold-btn"
          :class="{ 'is-holding': comparingOriginal }"
          :disabled="panelBusy"
          @pointerdown="comparingOriginal = true"
          @pointerup="stopCompare"
          @pointerleave="stopCompare"
          @pointercancel="stopCompare"
        >
          <EyeOutline aria-hidden="true" />
          <span>{{ t('imageEdit.compareHold') }}</span>
        </button>
      </div>
    </template>

    <ImageEditPanel
      v-if="editing"
      :src="currentSrc"
      :context="editing"
      :object-path="currentPath"
      @edited="onEdited"
      @busy-change="panelBusy = $event"
    />
  </MediaPreview>
</template>

<style scoped>
.revision-bar {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.revision-pills {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: 999px;
  background: rgb(255 255 255 / 5%);
  border: 1px solid rgb(255 255 255 / 10%);
}

.rev-pill {
  min-width: 34px !important;
  min-height: 22px !important;
  height: 22px;
  padding: 0 9px !important;
  border-radius: 999px !important;
  font-size: 11.5px;
  font-weight: 500;
  color: #9aa7ba !important;
}

.rev-pill.is-active {
  background: rgb(79 140 255 / 26%) !important;
  border-color: rgb(125 174 255 / 38%) !important;
  color: #f0f6ff !important;
}

.compare-hold-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 26px !important;
  height: 26px;
  padding: 0 10px !important;
  border-radius: 999px !important;
  border: 1px solid rgb(255 255 255 / 12%) !important;
  background: rgb(255 255 255 / 5%) !important;
  color: #c7d2e2 !important;
  font-size: 11.5px;
  user-select: none;
}

.compare-hold-btn svg {
  width: 13.5px !important;
  height: 13.5px !important;
}

.compare-hold-btn.is-holding {
  border-color: rgb(118 168 255 / 50%) !important;
  background: rgb(79 140 255 / 24%) !important;
  color: #ffffff !important;
}
</style>
