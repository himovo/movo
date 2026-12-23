<script setup lang="ts">
// Separate artifact card group. Rendered by ChatWindow after the assistant
// text so deliverables appear below the answer, like Claude Code.

import { computed, ref, watch } from 'vue'
import { t } from '../../composables/i18n'
import type { ArtifactItem } from '../../features/execution-v3/domain/delivery'
import { visibleAnswerArtifacts } from '../../features/execution-v3/domain/artifactVisibility'
import { withoutCodeChangeArtifacts } from '../chat/codeChangeArtifacts'
import type { DshTaskChangeSet } from '../../platform/types'
import ArtifactRow from './ArtifactRow.vue'
import ImageArtifactCard from './ImageArtifactCard.vue'
import { isImageArtifact } from '../../features/execution-v3/domain/artifactKind'
import { inlineImageUrls, imageIsInline } from '../../features/execution-v3/domain/inlineImageArtifacts'

const props = defineProps<{ store: { state: { artifacts: ArtifactItem[]; runStatus: string } }; codeChanges?: DshTaskChangeSet; content?: string }>()
const inlineImages = computed(() => inlineImageUrls(props.content || ''))
const visibleArtifacts = computed(() => withoutCodeChangeArtifacts(visibleAnswerArtifacts(
  props.store.state.artifacts, props.store.state.runStatus,
), props.codeChanges))
const collapsedCount = 3
const expanded = ref(false)
const remaining = computed(() => visibleArtifacts.value.length - collapsedCount)
const displayed = computed(() => expanded.value ? visibleArtifacts.value : visibleArtifacts.value.slice(0, collapsedCount))
watch(() => props.store, () => { expanded.value = false })

const emit = defineEmits<{
  (e: 'open',     a: ArtifactItem): void
  (e: 'edit',     a: ArtifactItem): void
  (e: 'preview',  a: ArtifactItem): void
  (e: 'export',   a: ArtifactItem): void
  (e: 'download', a: ArtifactItem): void
  (e: 'copy',     a: ArtifactItem): void
}>()
</script>

<template>
  <div v-if="visibleArtifacts.length" class="space-y-2">
    <template v-for="a in displayed" :key="a.id">
      <ImageArtifactCard v-if="isImageArtifact(a)" :artifact="a" :compact="imageIsInline(a, inlineImages)" @download="emit('download', $event)" />
      <ArtifactRow v-else
        :artifact="a"
        @open="emit('open', $event)"
        @edit="emit('edit', $event)"
        @preview="emit('preview', $event)"
        @export="emit('export', $event)"
        @download="emit('download', $event)"
        @copy="emit('copy', $event)"
      />
    </template>
    <button
      v-if="remaining > 0"
      type="button"
      class="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-sm opacity-80 hover:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500"
      :aria-expanded="expanded"
      @click="expanded = !expanded"
    >
      {{ expanded ? t('artifact.collapse') : t('artifact.showRemaining', { count: remaining }) }}
      <svg class="h-4 w-4" :class="{ 'rotate-180': expanded }" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
        <path d="m6 9 6 6 6-6" />
      </svg>
    </button>
  </div>
</template>
