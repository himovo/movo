<script setup lang="ts">
import { t } from '../../../composables/i18n'
import { isImageArtifact } from '../../../features/execution-v3/domain/artifactKind'
import { resolveArtifact } from '../../../registries/artifacts'
import { removeFolder, type Folder } from './tree'
import RemoveAttachment from './RemoveAttachment.vue'

defineProps<{ folder: Folder; editable?: boolean; nested?: boolean }>()

function size(bytes: number) {
  if (bytes < 1024) return bytes + ' B'
  return bytes < 1048576 ? (bytes / 1024).toFixed(1) + ' KB' : (bytes / 1048576).toFixed(1) + ' MB'
}
</script>

<template>
  <section class="attachment-folder" :class="{ 'folder-root': !nested, 'folder-child': nested, editable }">
    <details>
      <summary>
        <svg class="folder-chevron" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="m5.75 3.75 4.25 4.25-4.25 4.25" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
        <svg class="folder-icon" viewBox="0 0 36 36" fill="none" aria-hidden="true">
          <path d="M2 9a4 4 0 0 1 4-4h7.2c1.3 0 2 .4 3 1.5L19 9h11a4 4 0 0 1 4 4v13a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4Z" fill="#3569E9" />
          <rect x="6" y="11" width="24" height="13" rx="2" fill="#DAE9FF" />
          <rect x="4" y="13" width="28" height="12" rx="2" fill="white" />
          <path d="M1.3 17A2.8 2.8 0 0 1 4 14h28a2.8 2.8 0 0 1 2.7 3l-1 10.5A4 4 0 0 1 29.8 31H6.2a4 4 0 0 1-4-3.5Z" fill="#629BFF" />
          <path d="M2 23.5c11 1 21-1 32.4-5L33.7 27a4 4 0 0 1-4 4H6.3a4 4 0 0 1-4-4Z" fill="#497FF8" />
        </svg>
        <span class="folder-info">
          <span class="folder-name" :title="folder.name">{{ folder.name }}</span>
          <span class="folder-meta">{{ t(folder.count === 1 ? 'composer.singleFile' : 'composer.folderCount', { count: folder.count }) }} · {{ size(folder.size) }}</span>
        </span>
      </summary>
      <div class="folder-contents">
        <AttachmentFolder v-for="child in folder.folders.values()" :key="child.name" :folder="child" :editable="editable" nested />
        <div v-for="file in folder.files" :key="file.path" class="file-row">
          <button type="button" class="file-link" :title="file.path" :disabled="!file.open" @click="file.open?.()">
            <svg v-if="isImageArtifact({ filename: file.path })" class="file-icon" viewBox="0 0 20 20" fill="none" aria-hidden="true">
              <rect x="1" y="1" width="18" height="18" rx="4" fill="#8B72E8" />
              <circle cx="7" cy="7" r="2" fill="white" />
              <path d="m3 15 4-4 2 2 4-5 4 5v2Z" fill="white" />
            </svg>
            <img v-else class="file-icon" :src="resolveArtifact(file.path.split('.').pop()?.toLowerCase() || '').icon" alt="" />
            <span class="file-name">{{ file.path.split('/').pop() }}</span>
            <span v-if="!file.open" class="folder-meta">{{ t('composer.localFile') }}</span>
            <span class="folder-meta">{{ size(file.size) }}</span>
          </button>
          <RemoveAttachment v-if="editable && file.remove" :name="file.path" @remove="file.remove()" />
        </div>
      </div>
    </details>
    <RemoveAttachment v-if="editable" class="folder-remove" :name="folder.name" @remove="removeFolder(folder)" />
  </section>
</template>

<style scoped src="./attachmentFolder.css"></style>
