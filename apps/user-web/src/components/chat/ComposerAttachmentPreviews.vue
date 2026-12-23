<script setup lang="ts">
import { computed } from 'vue'
import AttachmentFolder from './attachments/AttachmentFolder.vue'
import { folderTree } from './attachments/tree'
import { relativePath } from './attachments/files'
import type { PendingDocument } from './types'

interface PendingImage {
  file: File
  previewUrl: string
}

const props = defineProps<{
  images: PendingImage[]
  documents: PendingDocument[]
  docIcon: (type: string) => string
}>()
const emit = defineEmits<{
  (e: 'image-preview', src: string, alt: string): void
  (e: 'remove-image', index: number): void
  (e: 'remove-document', index: number): void
  (e: 'document-preview', document: PendingDocument): void
}>()
const looseImages = computed(() => props.images.filter(item => !relativePath(item.file)))
const looseDocuments = computed(() => props.documents.filter(item => !relativePath(item.file)))
const folders = computed(() => folderTree([
  ...props.images.map(item => ({
    path: relativePath(item.file) || '', size: item.file.size,
    open: () => emit('image-preview', item.previewUrl, item.file.name),
    remove: () => emit('remove-image', props.images.indexOf(item)),
  })),
  ...props.documents.map(item => ({
    path: relativePath(item.file) || '', size: item.file.size,
    open: () => emit('document-preview', item),
    remove: () => emit('remove-document', props.documents.indexOf(item)),
  })),
]))
</script>

<template>
  <div v-if="images.length || documents.length" class="attachment-tray mb-1 flex max-h-[32vh] flex-wrap items-start gap-2 overflow-y-auto overscroll-contain px-0.5 py-1">
    <AttachmentFolder v-for="folder in folders.values()" :key="folder.name" :folder="folder" editable />
    <div v-if="looseImages.length" class="flex min-w-0 flex-wrap gap-2">
      <div v-for="(item, index) in looseImages" :key="`${item.file.name}-${index}`" class="relative">
        <img
          :src="item.previewUrl"
          :alt="item.file.name"
          class="h-16 w-24 cursor-zoom-in rounded-lg border border-gray-200 object-cover"
          @click="emit('image-preview', item.previewUrl, item.file.name)"
        />
        <button
          class="absolute -right-1 -top-1 h-5 w-5 rounded-full bg-black/70 text-xs text-white"
          @click="emit('remove-image', images.indexOf(item))"
        >x</button>
      </div>
    </div>
    <div v-if="looseDocuments.length" class="flex min-w-0 flex-wrap gap-2">
      <div
        v-for="(item, index) in looseDocuments"
        :key="`${item.file.name}-${index}`"
        class="relative flex cursor-pointer items-center gap-2 rounded-xl border border-gray-200 bg-white px-3 py-2 shadow-sm hover:bg-blue-50"
        role="button"
        tabindex="0"
        @click="emit('document-preview', item)"
        @keydown.enter.prevent="emit('document-preview', item)"
        @keydown.space.prevent="emit('document-preview', item)"
      >
        <img :src="docIcon(item.kind)" :alt="item.kind" class="h-8 w-8 object-contain" />
        <div class="max-w-[180px]">
          <div class="truncate text-sm font-medium text-slate-700">{{ item.file.name }}</div>
          <div class="text-xs text-slate-400">{{ item.kind.toUpperCase() }}</div>
        </div>
        <button
          type="button"
          class="absolute -right-1 -top-1 h-5 w-5 rounded-full bg-black/70 text-xs text-white"
          @click.stop="emit('remove-document', documents.indexOf(item))"
        >x</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.attachment-tray { scrollbar-width: thin; }
.attachment-tray > .folder-root { flex-shrink: 0; }
</style>
