<template>
  <div class="preview-page">
    <!-- Teleport the back button, file icon, name, and size to the left header area -->
    <Teleport v-if="headerTeleportReady" to="#header-title-teleport-target">
      <div v-if="document" class="header-doc-title-block">
        <n-button size="small" secondary @click="closePage" style="margin-right: 4px;">
          <template #icon>
            <span class="button-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24"><path d="M19 12H5" /><path d="M12 19l-7-7 7-7" /></svg>
            </span>
          </template>
          {{ t('legacy.back') }}
        </n-button>
        <FileIcon :ext="document.fileExt" :size="20" />
        <span class="header-doc-title" :title="document.name">{{ document.name }}</span>
        <span class="header-doc-meta">{{ formatFileSize(document.fileSize) }}</span>
      </div>
    </Teleport>

    <!-- Teleport download actions to the right header area -->
    <Teleport v-if="headerTeleportReady" to="#header-actions-teleport-target">
      <n-space :size="8">
        <n-button size="small" secondary :loading="downloading" :disabled="!objectUrl || downloading" @click="downloadFile">
          <template #icon>
            <span class="button-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24"><path d="M12 3v12" /><path d="M7 10l5 5 5-5" /><path d="M5 21h14" /></svg>
            </span>
          </template>
          {{ t('legacy.download') }}
        </n-button>
        <PreviewRegenerateAction v-if="document && (document.previewStatus !== 'failed' || document.previewKey)" :document-id="document.id" :file-ext="document.fileExt" :preview-status="document.previewStatus" @queued="reload" @completed="reload" />
        <component :is="adminProductUiExtension.knowledgeDocumentPublication" v-if="document && adminProductUiExtension.knowledgeDocumentPublication" :document-id="document.id" @open-versions="activePanel='versions'" />
      </n-space>
    </Teleport>

    <main class="detail-layout" :class="{ 'is-chunks-panel': activePanel === 'chunks' }">
      <section class="preview-shell">
        <n-spin :show="loading && !objectUrl">
          <template v-if="isConverting">
            <section class="converting-preview">
              <div class="converting-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" class="converting-spin"><path d="M21 12a9 9 0 0 0-15.3-6.4" /><path d="M3 3v5h5" /><path d="M3 12a9 9 0 0 0 15.3 6.4" /><path d="M21 21v-5h-5" /></svg>
              </div>
              <div class="converting-title">{{ t('legacy.generating_online_preview') }}</div>
              <div class="converting-copy">{{ t('legacy.the_document_is_being_converted_please_wait_the_page') }}</div>
              <n-button type="primary" secondary @click="reload">{{ t('legacy.refresh_manually') }}</n-button>
            </section>
          </template>

          <section v-else-if="document?.previewStatus === 'failed' && !document.previewKey" class="converting-preview">
            <n-empty :description="t('preview.failed')">
              <template #extra>
                <PreviewRegenerateAction inline :document-id="document.id" :file-ext="document.fileExt"
                  :preview-status="document.previewStatus" @queued="reload" @completed="reload" />
              </template>
            </n-empty>
          </section>

          <template v-else-if="errorText">
            <n-empty class="admin-centered-state" :description="errorText">
              <template #extra>
                <n-button type="primary" secondary @click="reload">{{ t('legacy.reload') }}</n-button>
              </template>
            </n-empty>
          </template>

          <template v-else-if="document && objectUrl">
            <ContinuousPdfPreview
              v-if="previewKind === 'pdf'"
              :url="objectUrl"
              :title="document.name"
              :http-headers="pdfRequestHeaders"
              :initial-page="targetPageNo"
            />
            <div v-else-if="previewKind === 'image'" class="image-preview">
              <img :src="objectUrl" :alt="document.name" />
            </div>
            <NativeDocumentPreview
              v-else-if="previewKind === 'markdown' || previewKind === 'text' || previewKind === 'html'"
              :kind="previewKind"
              :content="textContent"
              :highlight-texts="targetChunk?.text ? [targetChunk.text] : []"
            />
            <section v-else class="unsupported-preview">
              <div class="unsupported-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /><path d="M16 13H8" /><path d="M16 17H8" /></svg>
              </div>
              <div class="unsupported-title">{{ t('legacy.this_format_cannot_be_previewed_online') }}</div>
              <div class="unsupported-copy">{{ t('legacy.docx_pptx_xlsx_conversion_preview_can_be_added_later') }}</div>
              <n-button type="primary" secondary :loading="downloading" :disabled="downloading" @click="downloadFile">
                <template #icon>
                  <span class="button-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24"><path d="M12 3v12" /><path d="M7 10l5 5 5-5" /><path d="M5 21h14" /></svg>
                  </span>
                </template>
                {{ t('legacy.download_to_view') }}
              </n-button>
            </section>
          </template>

          <section v-else-if="document" class="preview-placeholder"></section>
        </n-spin>
      </section>

      <aside class="detail-sidebar">
        <section class="detail-panel">
          <section v-if="activePanel === 'detail'" class="detail-card">
            <div class="detail-card-title">{{ t('legacy.document_details') }}</div>
            <div class="meta-list">
              <div class="meta-row meta-row-full">
                <span>{{ t('legacy.file_name') }}</span>
                <strong>{{ document?.originalFilename || '-' }}</strong>
              </div>
              <div class="meta-grid">
                <div class="meta-row">
                  <span>{{ t('legacy.type') }}</span>
                  <div style="margin-top: 4px; display: inline-flex;">
                    <FileIcon v-if="document" :ext="document.fileExt" :show-label="true" />
                    <span v-else>-</span>
                  </div>
                </div>
                <div class="meta-row">
                  <span>{{ t('legacy.size_fd20702') }}</span>
                  <strong>{{ formatFileSize(document?.fileSize || 0) }}</strong>
                </div>
                <div class="meta-row">
                  <span>{{ t('legacy.storage') }}</span>
                  <strong>{{ document?.storageType === 'oss' ? 'OSS' : t('legacy.local') }}</strong>
                </div>
                <div class="meta-row">
                  <span>{{ t('legacy.uploaded_by') }}</span>
                  <strong>{{ document?.createdByName || '-' }}</strong>
                </div>
                <div class="meta-row">
                  <span>{{ t('legacy.updated_at') }}</span>
                  <strong>{{ formatAdminDateTime(document?.updatedAt, '-') }}</strong>
                </div>
                <div class="meta-row">
                  <span>{{ t('legacy.status') }}</span>
                  <div style="margin-top: 4px; display: inline-flex;">
                    <DocumentStatus v-if="document" :row="document" @retry="retryParse" />
                    <span v-else>-</span>
                  </div>
                </div>
                <div class="meta-row">
                  <span>{{ t('legacy.preview_status') }}</span>
                  <strong>{{ previewStatusLabel(document?.previewStatus || 'not_required') }}</strong>
                </div>
                <div class="meta-row">
                  <span>{{ t('legacy.segmentation_status') }}</span>
                  <strong>{{ processLabel(document?.chunkStatus || 'not_started') }}</strong>
                </div>
                <div class="meta-row">
                  <span>{{ t('legacy.segment_count') }}</span>
                  <strong>{{ document?.chunkCount || 0 }}</strong>
                </div>
              </div>
            </div>
          </section>

          <section v-else-if="activePanel === 'chunks'" class="chunks-card">
            <div class="chunks-head">
              <div>
                <div class="detail-card-title">{{ t('legacy.document_segments') }}</div>
                <div class="chunks-subtitle">{{ chunkTotalText }}</div>
              </div>
              <n-button size="small" secondary :loading="chunksLoading" @click="loadChunks">
                <template #icon>
                  <span class="button-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24"><path d="M21 12a9 9 0 0 0-15.3-6.4" /><path d="M3 3v5h5" /><path d="M3 12a9 9 0 0 0 15.3 6.4" /><path d="M21 21v-5h-5" /></svg>
                  </span>
                </template>
              </n-button>
            </div>

            <section v-if="targetChunkId" class="source-target-card">
              <div class="source-target-head">
                <span class="source-target-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24"><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></svg>
                </span>
                <div class="source-target-title">{{ t('legacy.current_source') }}</div>
              </div>
              <div class="source-target-meta">
                <span>{{ targetChunkId }}</span>
                <span v-if="targetPageNo">{{ t('legacy.page', { page: targetPageNo }) }}</span>
              </div>
              <div v-if="targetSourceText" class="source-target-path">{{ targetSourceText }}</div>
              <pre v-if="targetChunk" class="source-target-text">{{ targetChunk.text }}</pre>
              <div v-else-if="targetChunkLoading" class="source-target-loading">{{ t('legacy.loading_source') }}</div>
            </section>

            <div class="chunks-filter">
              <n-input
                v-model:value="chunkKeyword"
                size="small"
                clearable
                :placeholder="t('legacy.search_segment_content')"
                @keyup.enter="handleChunkSearch"
                @clear="handleChunkSearch"
              >
                <template #prefix>
                  <span class="input-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24"><path d="m21 21-4.35-4.35" /><circle cx="11" cy="11" r="7" /></svg>
                  </span>
                </template>
              </n-input>
            </div>

            <n-spin :show="chunksLoading">
              <section v-if="document && document.parseStatus === 'failed'" class="chunks-empty">
                <div class="empty-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24"><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" /><path d="M12 9v4" /><path d="M12 17h.01" /></svg>
                </div>
                <div class="empty-title">{{ t('legacy.parsing_failed') }}</div>
                <div class="empty-copy">{{ document.parseError || t('additional.please_upload_again_or_try_later') }}</div>
              </section>

              <section v-else-if="document && document.chunkStatus !== 'succeeded'" class="chunks-empty">
                <div class="empty-icon empty-icon-running" aria-hidden="true">
                  <svg viewBox="0 0 24 24"><path d="M21 12a9 9 0 0 0-15.3-6.4" /><path d="M3 3v5h5" /><path d="M3 12a9 9 0 0 0 15.3 6.4" /><path d="M21 21v-5h-5" /></svg>
                </div>
                <div class="empty-title">{{ t('legacy.generating_segments') }}</div>
                <div class="empty-copy">{{ t('additional.after_parsing_the_segments_saved_in_mongodb_will_appear') }}</div>
              </section>

              <section v-else-if="!chunks.length" class="chunks-empty">
                <div class="empty-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M4 4.5A2.5 2.5 0 0 1 6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5z" /><path d="M9 10h6" /><path d="M9 14h4" /></svg>
                </div>
                <div class="empty-title">{{ t('legacy.no_segments') }}</div>
                <div class="empty-copy">{{ t('legacy.this_document_has_no_segments_to_display') }}</div>
              </section>

              <div v-else class="chunk-list">
                <article
                  v-for="chunk in displayChunks"
                  :key="chunk.id"
                  class="chunk-item"
                  :class="{ 'is-target': chunk.chunkIds.includes(targetChunkId) }"
                  :data-chunk-id="chunk.chunkId"
                >
                  <div class="chunk-item-head">
                    <div class="chunk-index">#{{ String(chunk.ordinal + 1).padStart(3, '0') }}</div>
                    <div class="chunk-badges">
                      <span v-if="isImageDerivedChunk(chunk)" class="chunk-badge chunk-badge-image">{{ t('legacy.image_ocr') }}</span>
                      <span class="chunk-badge">{{ chunk.contentType || 'text' }}</span>
                      <span v-if="chunk.rowCount > 1" class="chunk-badge">{{ chunk.rowCount }} {{ t('additional.rows') }}</span>
                      <span v-if="chunk.pageNo" class="chunk-badge">{{ t('legacy.page', { page: chunk.pageNo }) }}</span>
                      <button
                        v-if="isImageDerivedChunk(chunk) && ['image', 'pdf'].includes(previewKind) && objectUrl"
                        type="button"
                        class="chunk-image-button"
                        @click="openChunkSourceImage(chunk)"
                      >
                        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><path d="m21 15-5-5L5 21" /></svg>
                        {{ t('legacy.view_image') }}
                      </button>
                    </div>
                  </div>
                  <div v-if="chunk.titlePath.length" class="chunk-title-path">{{ chunk.titlePath.join(' / ') }}</div>
                  <pre class="chunk-text">{{ chunk.text }}</pre>
                </article>
              </div>
            </n-spin>

            <n-pagination
              v-if="chunkPagination.total > chunkPagination.pageSize"
              v-model:page="chunkPagination.page"
              v-model:page-size="chunkPagination.pageSize"
              :item-count="chunkPagination.total"
              :page-sizes="[10, 20, 50]"
              size="small"
              show-size-picker
              class="chunks-pagination"
              @update:page="loadChunks"
              @update:page-size="handleChunkPageSizeChange"
            />
          </section>

          <section v-else-if="activePanel === 'versions'" class="permission-card"><component :is="adminProductUiExtension.knowledgeDocumentVersions" v-if="document" :document-id="document.id" /></section>
          <section v-else-if="activePanel === 'permissions'" class="permission-card">
            <ProductKnowledgeDocumentPermissions
              v-if="ProductKnowledgeDocumentPermissions && document"
              :document-id="document.id"
            />
          </section>
        </section>

        <nav class="detail-rail" :aria-label="t('legacy.detail_navigation')">
          <button
            type="button"
            class="rail-button"
            :class="{ active: activePanel === 'detail' }"
            :title="t('legacy.document_details')"
            :aria-label="t('legacy.document_details')"
            @click="activePanel = 'detail'"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /><path d="M16 13H8" /><path d="M16 17H8" /></svg>
          </button>
          <button
            type="button"
            class="rail-button"
            :class="{ active: activePanel === 'chunks' }"
            :title="t('legacy.document_segments')"
            :aria-label="t('legacy.document_segments')"
            @click="openChunksPanel"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16" /><path d="M4 12h16" /><path d="M4 18h10" /><path d="M3 4v4" /><path d="M3 10v4" /><path d="M3 16v4" /></svg>
            <span v-if="document?.chunkCount" class="rail-count">{{ document.chunkCount }}</span>
          </button>
          <button v-if="adminProductUiExtension.knowledgeDocumentVersions" type="button" class="rail-button" :class="{active:activePanel==='versions'}" :title="t('enterprise.versions')" :aria-label="t('enterprise.versions')" @click="activePanel='versions'"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M3 12a9 9 0 1 0 3-6M3 3v6h6M12 7v5l3 2" /></svg></button>
          <button
            v-if="ProductKnowledgeDocumentPermissions"
            type="button"
            class="rail-button"
            :class="{ active: activePanel === 'permissions' }"
            :title="t('legacy.document_permissions')"
            :aria-label="t('legacy.document_permissions')"
            @click="activePanel = 'permissions'"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="15" r="4" /><path d="m11 12 8-8" /><path d="m16 7 2 2" /><path d="m14 9 2 2" /></svg>
          </button>
        </nav>
      </aside>
    </main>

    <n-modal v-model:show="imagePreviewVisible" class="chunk-image-modal">
      <div class="chunk-image-modal-body">
        <button type="button" class="chunk-image-modal-close" :aria-label="t('legacy.close')" @click="imagePreviewVisible = false">×</button>
        <n-spin :show="imagePreviewLoading">
          <img v-if="imagePreviewUrl" :src="imagePreviewUrl" :alt="document?.name || t('additional.image_source')" />
        </n-spin>
      </div>
    </n-modal>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import adminProductUiExtension from '@movo-admin-product-extension';
import { useRoute, useRouter } from 'vue-router';
import axios from 'axios';
import { apiClient } from '@/api/client';
import {
  fetchKnowledgeDocument,
  fetchKnowledgeDocumentChunk,
  fetchKnowledgeDocumentChunks,
  knowledgeDocumentPreviewUrl,
  type KnowledgeDocumentChunkItem,
  type KnowledgeDocumentItem,
} from '@/api/knowledge-documents';
import { retryKnowledgeDocument } from '@/utils/knowledgeDocumentRetry';
import { t } from '@/composables/i18n';
import { localizedServerText } from '@/utils/serverText';
import { formatAdminDateTime } from '@/composables/adminTimezone';
import FileIcon from '@/components/FileIcon.vue';
import DocumentStatus from '@/components/DocumentStatus.vue';
import NativeDocumentPreview from '@/components/NativeDocumentPreview.vue';
import ContinuousPdfPreview from '@/components/ContinuousPdfPreview.vue';
import { useAuthStore } from '@/stores/auth';
import PreviewRegenerateAction from './PreviewRegenerateAction.vue';
import { shouldPollDocument } from './documentPolling';
import { loadPdfjs } from '@/utils/pdfjs';

interface DisplayChunkItem extends KnowledgeDocumentChunkItem {
  chunkIds: string[];
  rowCount: number;
}

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const loading = ref(false);
const document = ref<KnowledgeDocumentItem | null>(null);
const objectUrl = ref('');
const textContent = ref('');
const errorText = ref('');
const isConverting = ref(false);
const pollTimer = ref<number | null>(null);
const downloading = ref(false);
const headerTeleportReady = ref(false);
const activePanel = ref<'detail' | 'chunks' | 'permissions' | 'versions'>('detail');
const ProductKnowledgeDocumentPermissions = adminProductUiExtension.knowledgeDocumentPermissions;
const chunkStage = 'rag';
const chunksLoading = ref(false);
const chunks = ref<KnowledgeDocumentChunkItem[]>([]);
const imagePreviewVisible = ref(false);
const imagePreviewLoading = ref(false);
const imagePreviewUrl = ref('');
const targetChunk = ref<KnowledgeDocumentChunkItem | null>(null);
const targetChunkLoading = ref(false);
const chunkKeyword = ref('');
const chunkPagination = reactive({
  page: 1,
  pageSize: 20,
  total: 0,
});

const documentId = computed(() => String(route.params.id || ''));
const pdfRequestHeaders = computed<Record<string, string>>(() => {
  const headers: Record<string, string> = {};
  if (authStore.token) {
    headers.Authorization = `Bearer ${authStore.token}`;
  }
  return headers;
});
const targetChunkId = computed(() => String(route.query.chunkId || '').trim());
const targetPageNo = computed(() => {
  const value = Number(route.query.pageNo || targetChunk.value?.pageNo || 0);
  return Number.isFinite(value) && value > 0 ? value : null;
});
const chunkTotalText = computed(() => {
  const fallback = document.value?.ragChunkCount || document.value?.chunkCount || 0;
  return t('legacy.segments', { count: chunkPagination.total || fallback });
});

const displayChunks = computed<DisplayChunkItem[]>(() => {
  const output: DisplayChunkItem[] = [];
  const tableGroups = new Map<string, DisplayChunkItem>();
  for (const chunk of chunks.value) {
    const tableContext = (chunk.metadata || {}).tableContext || {};
    const tableRef = String(tableContext.tableRef || '').trim();
    if (chunk.contentType === 'table_row' && tableRef) {
      const existing = tableGroups.get(tableRef);
      if (existing) {
        existing.chunkIds.push(chunk.chunkId);
        existing.rowCount += 1;
        existing.text = mergeTableRowMarkdown(existing.text, chunk.text);
        continue;
      }
      const group: DisplayChunkItem = {
        ...chunk,
        id: `${chunk.documentId}:table:${tableRef}`,
        contentType: 'table',
        chunkIds: [chunk.chunkId],
        rowCount: 1,
        metadata: {
          ...chunk.metadata,
          tableGroup: {
            tableRef,
            displayMode: 'grouped',
          },
        },
      };
      tableGroups.set(tableRef, group);
      output.push(group);
      continue;
    }
    output.push({ ...chunk, chunkIds: [chunk.chunkId], rowCount: 1 });
  }
  return output;
});

const targetSourceText = computed(() => {
  if (!targetChunkId.value) return '';
  if (targetChunk.value?.titlePath?.length) {
    return targetChunk.value.titlePath.join(' / ');
  }
  return targetPageNo.value ? t('legacy.located_at_page', { page: targetPageNo.value }) : t('legacy.located_at_the_cited_segment');
});
const previewKind = computed(() => {
  const mime = document.value?.mimeType || '';
  const previewMime = document.value?.previewMimeType || '';
  const ext = (document.value?.fileExt || '').toLowerCase();
  const effectiveMime = String(previewMime || mime).toLowerCase();
  if (effectiveMime.includes('pdf') || ext === 'pdf' || ['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx'].includes(ext)) return 'pdf';
  if (effectiveMime.includes('markdown') || ['md', 'markdown'].includes(ext)) return 'markdown';
  if (effectiveMime.includes('html') || ['html', 'htm'].includes(ext)) return 'html';
  if (mime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)) return 'image';
  if (effectiveMime.startsWith('text/') || ['txt', 'csv', 'json', 'tsv', 'log'].includes(ext)) return 'text';
  return 'unsupported';
});

function isImageDerivedChunk(chunk: KnowledgeDocumentChunkItem) {
  const metadata = chunk.metadata || {};
  const sourceKinds = Array.isArray(metadata.sourceKinds) ? metadata.sourceKinds : [];
  const sourceParsers = Array.isArray(metadata.sourceParsers) ? metadata.sourceParsers : [];
  return previewKind.value === 'image'
    || chunk.contentType === 'image'
    || metadata.sourceKind === 'image_ocr'
    || sourceKinds.includes('image_ocr')
    || sourceParsers.includes('rapidocr');
}

async function openChunkSourceImage(chunk: KnowledgeDocumentChunkItem) {
  imagePreviewVisible.value = true;
  imagePreviewLoading.value = true;
  imagePreviewUrl.value = '';
  try {
    if (previewKind.value === 'image') {
      imagePreviewUrl.value = objectUrl.value;
      return;
    }
    if (previewKind.value !== 'pdf' || !objectUrl.value) {
      return;
    }
    const pdfjs = await loadPdfjs();
    const pdf = await pdfjs.getDocument({
      url: objectUrl.value,
      httpHeaders: pdfRequestHeaders.value,
      rangeChunkSize: 256 * 1024,
      disableAutoFetch: true,
      disableStream: true,
    }).promise;
    try {
      const requestedPage = Number(chunk.pageNo || 1);
      const pageNumber = Math.min(pdf.numPages, Math.max(1, Number.isFinite(requestedPage) ? requestedPage : 1));
      const page = await pdf.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1.5 });
      const canvas = window.document.createElement('canvas');
      const context = canvas.getContext('2d');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      if (!context) return;
      await page.render({ canvas, canvasContext: context, viewport }).promise;
      imagePreviewUrl.value = canvas.toDataURL('image/png');
    } finally {
      await pdf.destroy();
    }
  } catch (error) {
    window.alert(readError(error, t('additional.image_failed_to_load')));
    imagePreviewVisible.value = false;
  } finally {
    imagePreviewLoading.value = false;
  }
}

function revokeObjectUrl() {
  if (objectUrl.value) {
    if (objectUrl.value.startsWith('blob:')) {
      URL.revokeObjectURL(objectUrl.value);
    }
    objectUrl.value = '';
  }
  textContent.value = '';
}

function formatFileSize(bytes: number) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value.toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

function readError(error: unknown, fallback: string) {
  if (axios.isAxiosError(error)) {
    return localizedServerText(error.response?.data?.detail || error.message, fallback);
  }
  if (error instanceof Error) {
    return error.message || fallback;
  }
  return fallback;
}

function mergeTableRowMarkdown(current: string, next: string) {
  const currentLines = String(current || '').split('\n').filter((line) => line.trim());
  const nextLines = String(next || '').split('\n').filter((line) => line.trim());
  if (currentLines.length < 3 || nextLines.length < 3) {
    return [current, next].filter(Boolean).join('\n\n');
  }
  return [...currentLines, ...nextLines.slice(2)].join('\n');
}

function processLabel(value: string) {
  const map: Record<string, string> = {
    not_started: t('additional.not_started'),
    queued: t('legacy.queued'),
    running: t('legacy.running'),
    succeeded: t('legacy.success_51991a5'),
    failed: t('legacy.failed'),
  };
  return map[value] || value;
}

function previewStatusLabel(value: string) {
  const map: Record<string, string> = {
    not_required: t('legacy.no_conversion_needed'),
    pending: t('legacy.waiting_to_generate'),
    queued: t('legacy.queued_4dcbbcf'),
    running: t('legacy.generating'),
    succeeded: t('legacy.generated'),
    failed: t('legacy.failed_to_generate'),
  };
  return map[value] || value;
}

async function loadChunks() {
  if (!documentId.value) {
    return;
  }
  chunksLoading.value = true;
  try {
    const result = await fetchKnowledgeDocumentChunks(documentId.value, {
      page: chunkPagination.page,
      pageSize: chunkPagination.pageSize,
      keyword: chunkKeyword.value.trim(),
      chunkStage,
    });
    const items = result.items;
    if (targetChunk.value && !items.some((item) => item.chunkId === targetChunk.value?.chunkId)) {
      chunks.value = [targetChunk.value, ...items];
    } else {
      chunks.value = items;
    }
    chunkPagination.total = result.total;
  } catch (error) {
    window.alert(readError(error, t('legacy.failed_to_load_segments')));
  } finally {
    chunksLoading.value = false;
  }
}

async function loadTargetChunk() {
  if (!documentId.value || !targetChunkId.value) {
    targetChunk.value = null;
    return;
  }
  targetChunkLoading.value = true;
  try {
    targetChunk.value = await fetchKnowledgeDocumentChunk(documentId.value, targetChunkId.value, chunkStage);
    const exists = chunks.value.some((item) => item.chunkId === targetChunk.value?.chunkId);
    if (targetChunk.value && !exists) {
      chunks.value = [targetChunk.value, ...chunks.value];
    }
  } catch (error) {
    console.warn('target chunk load failed', error);
    targetChunk.value = null;
  } finally {
    targetChunkLoading.value = false;
  }
}

function openChunksPanel() {
  activePanel.value = 'chunks';
  if (!chunks.value.length && !chunksLoading.value) {
    void loadChunks();
  }
  if (document.value?.chunkStatus !== 'succeeded' && document.value?.parseStatus !== 'failed') {
    startPolling();
  }
}

function scrollToTargetChunk() {
  if (!targetChunkId.value) {
    return;
  }
  const escaped = window.CSS?.escape ? window.CSS.escape(targetChunkId.value) : targetChunkId.value.replace(/"/g, '\\"');
  const node = window.document.querySelector<HTMLElement>(`[data-chunk-id="${escaped}"]`);
  node?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

async function applySourceTarget() {
  if (!targetChunkId.value && !targetPageNo.value) {
    return;
  }
  activePanel.value = 'chunks';
  await loadTargetChunk();
  await nextTick();
  scrollToTargetChunk();
}

function handleChunkSearch() {
  chunkPagination.page = 1;
  void loadChunks();
}

function handleChunkPageSizeChange() {
  chunkPagination.page = 1;
  void loadChunks();
}

function stopPolling() {
  if (pollTimer.value !== null) {
    window.clearInterval(pollTimer.value);
    pollTimer.value = null;
  }
}

function startPolling() {
  if (pollTimer.value !== null) {
    return;
  }
  let requestInFlight = false;
  const timer = window.setInterval(async () => {
    if (requestInFlight) return;
    requestInFlight = true;
    const id = documentId.value;
    try {
      const doc = await fetchKnowledgeDocument(id);
      if (pollTimer.value !== timer || documentId.value !== id) return;
      const previewWasPending = ['pending','queued','running'].includes(document.value?.previewStatus || '');
      document.value = doc;
      if ((isConverting.value || previewWasPending) && (doc.previewStatus === 'succeeded' || doc.previewStatus === 'failed')) {
        isConverting.value = false;
        void reload();
      }
      if (activePanel.value === 'chunks' && doc.chunkStatus === 'succeeded') {
        void loadChunks();
      }
      if (!shouldPollDocument(doc)) {
        stopPolling();
      }
    } catch (error) {
      console.error(error);
    } finally {
      requestInFlight = false;
    }
  }, 5000);
  pollTimer.value = timer;
}

async function loadBlob() {
  isConverting.value = false;
  try {
    revokeObjectUrl();
    if (previewKind.value === 'pdf') {
      const status = document.value?.previewStatus;
      const convertedOfficeFile = ['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx']
        .includes(String(document.value?.fileExt || '').toLowerCase());
      if (convertedOfficeFile && !document.value?.previewKey && ['pending', 'queued', 'running'].includes(String(status))) {
        isConverting.value = true;
        startPolling();
        return;
      }
      if (convertedOfficeFile && !document.value?.previewKey && status === 'failed') {
        throw new Error(document.value?.previewError || t('additional.failed_to_generate_preview_file'));
      }
      objectUrl.value = knowledgeDocumentPreviewUrl(documentId.value) + '?revision=' + encodeURIComponent(document.value?.previewUpdatedAt || '');
      return;
    }
    const response = await apiClient.get<Blob>(`/api/knowledge/documents/${documentId.value}/preview`, {
      responseType: 'blob',
      timeout: 120000,
    });
    const blob = response.data;
    objectUrl.value = URL.createObjectURL(blob);
    if (previewKind.value === 'text' || previewKind.value === 'markdown' || previewKind.value === 'html') {
      textContent.value = await blob.text();
    } else {
      textContent.value = '';
    }
  } catch (error) {
    if (axios.isAxiosError(error) && error.response?.status === 409) {
      const status = document.value?.previewStatus;
      if (status === 'pending' || status === 'queued' || status === 'running') {
        isConverting.value = true;
        startPolling();
        return;
      }
    }
    throw error;
  }
}

async function reload() {
  if (!documentId.value) {
    errorText.value = t('additional.invalid_document_id');
    return;
  }
  loading.value = true;
  errorText.value = '';
  try {
    document.value = await fetchKnowledgeDocument(documentId.value);
    if (shouldPollDocument(document.value)) startPolling();
  } catch (error) {
    errorText.value = readError(error, t('additional.failed_to_load_document_details'));
    loading.value = false;
    return;
  }

  try {
    if (targetChunkId.value && !targetChunk.value) {
      await loadTargetChunk();
    }
    await loadBlob();
    await applySourceTarget();
  } catch (error) {
    errorText.value = readError(error, t('additional.failed_to_load_document_preview'));
  } finally {
    loading.value = false;
  }
}

async function retryParse() {
  if (!document.value) {
    return;
  }
  try {
    document.value = await retryKnowledgeDocument(document.value);
    activePanel.value = 'detail';
    chunks.value = [];
    chunkPagination.page = 1;
    chunkPagination.total = 0;
    startPolling();
  } catch (error) {
    window.alert(readError(error, t('additional.failed_to_relearn')));
  }
}

async function downloadFile() {
  if (!document.value) {
    return;
  }
  downloading.value = true;
  try {
    const response = await apiClient.get<Blob>(`/api/knowledge/documents/${document.value.id}/content`, {
      responseType: 'blob',
      timeout: 180000,
    });
    const blob = response.data;
    const url = URL.createObjectURL(blob);
    const link = window.document.createElement('a');
    link.href = url;
    link.download = document.value.originalFilename || document.value.name || 'document';
    window.document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  } catch (error) {
    window.alert(readError(error, t('additional.failed_to_download_file')));
  } finally {
    downloading.value = false;
  }
}

function closePage() {
  void router.push({ name: 'KnowledgeDocuments' });
}

function refreshHeaderTeleportReady(attempt = 0) {
  const ready = Boolean(
    window.document.querySelector('#header-title-teleport-target')
      && window.document.querySelector('#header-actions-teleport-target'),
  );
  headerTeleportReady.value = ready;
  if (!ready && attempt < 5) {
    window.requestAnimationFrame(() => refreshHeaderTeleportReady(attempt + 1));
  }
}

onMounted(async () => {
  await nextTick();
  window.requestAnimationFrame(refreshHeaderTeleportReady);
  void reload();
});
onBeforeUnmount(() => {
  // Reset teleport readiness to clean up injected header elements and avoid duplication on navigation
  headerTeleportReady.value = false;
  revokeObjectUrl();
  stopPolling();
});

watch(activePanel, (value) => {
  if (value === 'chunks') {
    void loadChunks();
  }
});

watch(
  () => [route.query.chunkId, route.query.pageNo],
  () => {
    void applySourceTarget();
  },
);

watch(documentId, (next, previous) => {
  if (!next || next === previous) {
    return;
  }
  chunks.value = [];
  targetChunk.value = null;
  chunkPagination.page = 1;
  chunkPagination.total = 0;
  void reload();
});
</script>

<style scoped>
.preview-page {
  height: calc(100vh - 65px);
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 12px;
}

.preview-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
  padding: 14px 16px;
  border: 1px solid #e6ebf5;
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 4px 14px rgba(16, 38, 84, 0.05);
}

.title-block {
  min-width: 0;
}

.title-row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.title-icon,
.button-icon {
  display: inline-flex;
  width: 16px;
  height: 16px;
}

.title-icon {
  color: #366aff;
}

.title-icon svg,
.button-icon svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.page-title {
  min-width: 0;
  overflow: hidden;
  color: #17233d;
  font-size: 16px;
  font-weight: 800;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.page-meta {
  margin-top: 4px;
  color: #687789;
  font-size: 12px;
}

.detail-layout {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(560px, 1fr) clamp(520px, 34vw, 720px);
  gap: 14px;
}

.detail-layout.is-chunks-panel {
  grid-template-columns: minmax(620px, 1fr) clamp(520px, 34vw, 680px);
}

.preview-shell {
  min-height: 0;
  overflow: hidden;
  border: 1px solid #e6ebf5;
  border-radius: 8px;
  background: #fff;
}

.preview-shell :deep(.n-spin-container),
.preview-shell :deep(.n-spin-content) {
  height: 100%;
  min-height: 0;
}

.detail-sidebar {
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 48px;
  gap: 10px;
}

.detail-panel {
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.detail-rail {
  min-height: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 8px 6px;
  border: 1px solid #e6ebf5;
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 4px 14px rgba(16, 38, 84, 0.04);
}

.rail-button {
  position: relative;
  width: 34px;
  height: 34px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: #687789;
  cursor: pointer;
  transition: color 0.16s ease, background 0.16s ease, border-color 0.16s ease;
}

.rail-button:hover,
.rail-button.active {
  border-color: #dbe6ff;
  background: #f1f5ff;
  color: #366aff;
}

.rail-button svg {
  width: 18px;
  height: 18px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.rail-count {
  position: absolute;
  top: -5px;
  right: -5px;
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  border: 1px solid #fff;
  border-radius: 999px;
  background: #366aff;
  color: #fff;
  font-size: 10px;
  line-height: 14px;
  font-weight: 700;
}

.detail-card {
  min-height: 0;
  padding: 16px;
  border: 1px solid #e6ebf5;
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 4px 14px rgba(16, 38, 84, 0.04);
}

.chunks-card {
  min-height: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  padding: 14px;
  border: 1px solid #e6ebf5;
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 4px 14px rgba(16, 38, 84, 0.04);
}

.permission-card {
  min-height: 0;
  height: 100%;
  overflow-y: auto;
  padding: 16px;
  border: 1px solid #e6ebf5;
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 4px 14px rgba(16, 38, 84, 0.04);
}

.detail-card-title {
  color: #17233d;
  font-size: 15px;
  font-weight: 800;
}

.chunks-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.chunks-subtitle {
  margin-top: 4px;
  color: #7a8797;
  font-size: 12px;
}

.source-target-card {
  margin-top: 12px;
  padding: 12px;
  border: 1px solid #cfe0ff;
  border-radius: 8px;
  background: linear-gradient(180deg, #f7faff 0%, #ffffff 100%);
  box-shadow: 0 8px 20px rgba(54, 106, 255, 0.08);
}

.source-target-head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.source-target-icon {
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  color: #366aff;
  background: #eaf1ff;
}

.source-target-icon svg {
  width: 15px;
  height: 15px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.source-target-title {
  color: #17233d;
  font-size: 13px;
  font-weight: 800;
}

.source-target-meta {
  margin-top: 8px;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.source-target-meta span {
  min-height: 22px;
  display: inline-flex;
  align-items: center;
  border-radius: 999px;
  background: #eef4ff;
  padding: 0 8px;
  color: #3158bc;
  font-size: 12px;
  font-weight: 700;
}

.source-target-path {
  margin-top: 8px;
  color: #687789;
  font-size: 12px;
  line-height: 1.6;
}

.source-target-text {
  margin: 10px 0 0;
  max-height: 150px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
  color: #24324a;
  font-family: inherit;
  font-size: 13px;
  line-height: 1.7;
}

.source-target-loading {
  margin-top: 8px;
  color: #7a8797;
  font-size: 12px;
}

.chunks-filter {
  margin-top: 12px;
}

.input-icon {
  display: inline-flex;
  width: 15px;
  height: 15px;
  color: #8a96a8;
}

.input-icon svg {
  width: 15px;
  height: 15px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.chunks-card :deep(.n-spin-container),
.chunks-card :deep(.n-spin-content) {
  min-height: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
}

.chunk-list {
  min-height: 0;
  flex: 1;
  overflow: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 12px;
  padding-right: 2px;
}

.chunk-item {
  padding: 12px;
  border: 1px solid #e8eef7;
  border-radius: 8px;
  background: #fbfdff;
}

.chunk-item.is-target {
  border-color: #366aff;
  background: #f5f8ff;
  box-shadow: 0 10px 24px rgba(54, 106, 255, 0.14);
}

.chunk-item-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.chunk-index {
  color: #366aff;
  font-size: 12px;
  font-weight: 800;
}

.chunk-badges {
  min-width: 0;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  justify-content: flex-end;
}

.chunk-badge {
  max-width: 112px;
  height: 20px;
  display: inline-flex;
  align-items: center;
  padding: 0 7px;
  border-radius: 999px;
  background: #eef4ff;
  color: #456083;
  font-size: 11px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chunk-badge-image {
  background: #e9f8ef;
  color: #18794e;
}

.chunk-image-button {
  height: 24px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0 8px;
  border: 1px solid #b8caff;
  border-radius: 6px;
  background: #fff;
  color: #366aff;
  font-size: 11px;
  cursor: pointer;
}

.chunk-image-button:hover {
  background: #f1f5ff;
}

.chunk-image-button svg {
  width: 13px;
  height: 13px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.chunk-image-modal-body {
  position: relative;
  max-width: min(92vw, 1200px);
  max-height: 90vh;
  padding: 12px;
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 24px 64px rgba(15, 23, 42, 0.28);
}

.chunk-image-modal-body img {
  display: block;
  max-width: 100%;
  max-height: calc(90vh - 24px);
  object-fit: contain;
}

.chunk-image-modal-close {
  position: absolute;
  top: 18px;
  right: 18px;
  z-index: 1;
  width: 30px;
  height: 30px;
  border: 0;
  border-radius: 50%;
  background: rgba(15, 23, 42, 0.72);
  color: #fff;
  font-size: 22px;
  line-height: 28px;
  cursor: pointer;
}

.chunk-title-path {
  margin-top: 8px;
  color: #516071;
  font-size: 12px;
  font-weight: 650;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.chunk-text {
  max-height: 220px;
  margin: 9px 0 0;
  overflow: auto;
  color: #25324a;
  font-family: "SFMono-Regular", Consolas, "Liberation Mono", monospace;
  font-size: 12px;
  line-height: 1.65;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.chunks-empty {
  min-height: 260px;
  flex: 1;
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 10px;
  padding: 24px;
  text-align: center;
}

.empty-icon {
  display: grid;
  width: 44px;
  height: 44px;
  place-items: center;
  border-radius: 10px;
  background: #eef4ff;
  color: #366aff;
}

.empty-icon svg {
  width: 22px;
  height: 22px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.empty-icon-running svg {
  animation: converting-spin-animation 1.4s linear infinite;
}

.empty-title {
  color: #17233d;
  font-size: 14px;
  font-weight: 800;
}

.empty-copy {
  max-width: 260px;
  color: #687789;
  font-size: 12px;
  line-height: 1.6;
}

.chunks-pagination {
  margin-top: 12px;
  justify-content: flex-end;
}

.meta-list {
  display: grid;
  gap: 12px;
  margin-top: 14px;
}

.meta-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px 14px;
}

.meta-row {
  display: grid;
  gap: 4px;
  min-width: 0;
}

.meta-row-full strong {
  white-space: normal;
  overflow-wrap: anywhere;
}

.meta-row span {
  color: #7a8797;
  font-size: 12px;
}

.meta-row strong {
  min-width: 0;
  overflow: hidden;
  color: #23324f;
  font-size: 13px;
  font-weight: 650;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.image-preview {
  width: 100%;
  height: 100%;
  overflow: auto;
  display: grid;
  place-items: center;
  padding: 24px;
  background: #f8fafc;
}

.image-preview img {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  box-shadow: 0 10px 32px rgba(15, 31, 69, 0.12);
}

.text-preview {
  height: 100%;
  margin: 0;
  overflow: auto;
  padding: 24px;
  color: #17233d;
  background: #fbfdff;
  font-family: "SFMono-Regular", Consolas, "Liberation Mono", monospace;
  font-size: 13px;
  line-height: 1.7;
  white-space: pre-wrap;
}

.unsupported-preview {
  height: 100%;
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 12px;
  padding: 32px;
  text-align: center;
}

.converting-preview {
  height: 100%;
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 12px;
  padding: 32px;
  text-align: center;
  background: #f8fafc;
}

.converting-icon {
  display: grid;
  width: 56px;
  height: 56px;
  place-items: center;
  border-radius: 12px;
  background: #eaf0ff;
  color: #366aff;
}

.converting-icon svg {
  width: 26px;
  height: 26px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.converting-spin {
  animation: converting-spin-animation 1.5s linear infinite;
}

@keyframes converting-spin-animation {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}

.converting-title {
  color: #17233d;
  font-size: 16px;
  font-weight: 800;
}

.converting-copy {
  max-width: 420px;
  color: #687789;
  font-size: 13px;
  line-height: 1.6;
}

.preview-placeholder {
  height: 100%;
  display: grid;
  place-items: center;
  background: #f8fafc;
}

.unsupported-icon {
  display: grid;
  width: 56px;
  height: 56px;
  place-items: center;
  border-radius: 12px;
  background: #eaf0ff;
  color: #366aff;
}

.unsupported-icon svg {
  width: 26px;
  height: 26px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.unsupported-title {
  color: #17233d;
  font-size: 16px;
  font-weight: 800;
}

.unsupported-copy {
  max-width: 420px;
  color: #687789;
  font-size: 13px;
  line-height: 1.6;
}

.header-doc-title-block {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: 550px;
  min-width: 0;
}

.header-doc-title {
  font-size: 14px;
  font-weight: 700;
  color: #1f2d3d;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  line-height: 1.2;
}

html.dark .header-doc-title {
  color: #e2e8f0;
}

.header-doc-meta {
  font-size: 11px;
  color: #8892a0;
  background: #f1f3f6;
  padding: 2px 6px;
  border-radius: 4px;
  white-space: nowrap;
  line-height: 1;
}

html.dark .header-doc-meta {
  background: #232a35;
  color: #718096;
}

@media (max-width: 1440px) {
  .detail-layout {
    grid-template-columns: minmax(520px, 1fr) clamp(480px, 38vw, 640px);
  }

  .detail-layout.is-chunks-panel {
    grid-template-columns: minmax(560px, 1fr) clamp(480px, 38vw, 620px);
  }
}

@media (max-width: 1180px) {
  .detail-layout {
    grid-template-columns: 1fr;
    grid-template-rows: minmax(520px, 1fr) 520px;
  }

  .detail-layout.is-chunks-panel {
    grid-template-columns: 1fr;
  }
}
</style>
