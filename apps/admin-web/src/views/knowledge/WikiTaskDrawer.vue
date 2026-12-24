<template>
  <n-drawer :show="show" :width="420" placement="right" @update:show="value => { if (!value) emit('close'); }">
    <n-drawer-content :body-content-style="!tasks.items.length ? { display: 'flex', flexDirection: 'column' } : undefined" :title="t('wiki.tasks.title')" closable>
      <p class="task-help">{{ t('wiki.tasks.help') }}</p>
      <div class="task-summary"><span>{{ t('wiki.tasks.runningCount').replace('{count}', String(tasks.runningCount)) }}</span><span>{{ t('wiki.tasks.queuedCount').replace('{count}', String(tasks.queuedCount)) }}</span></div>
      <div v-if="!tasks.items.length" class="task-empty">{{ t('wiki.tasks.empty') }}</div>
      <div v-for="document in tasks.items" :key="document.id" class="task-row">
        <div class="task-heading"><strong :title="document.name">{{ document.name }}</strong><n-tag size="small" :type="tagType(document.status)">{{ t(`wiki.status.${document.status}`) }}</n-tag></div>
        <div class="task-stage"><span>{{ t(`wiki.stage.${knownStage(document.stage || document.status)}`) }}</span><span v-if="document.status === 'running'">{{ document.progress }}%</span></div>
        <n-progress v-if="document.status === 'queued' || document.status === 'running'" type="line" :percentage="document.progress" :height="6" :show-indicator="false" :status="document.status === 'queued' ? 'default' : 'success'" />
        <p v-if="document.status === 'failed' && document.error" class="task-error">{{ generationTaskError(document.error) }}</p>
        <small v-if="document.status === 'ready' && document.pageCount">{{ t('wiki.tasks.pageCount').replace('{count}', String(document.pageCount)) }}</small>
      </div>
      <n-pagination v-if="tasks.total > tasks.pageSize" class="task-pagination" :page="tasks.page" :page-count="Math.ceil(tasks.total / tasks.pageSize)" size="small" @update:page="emit('page', $event)" />
    </n-drawer-content>
  </n-drawer>
</template>

<script setup lang="ts">
import { NDrawer, NDrawerContent, NPagination, NProgress, NTag } from 'naive-ui';
import { t } from '@/composables/i18n';
import { generationTaskError } from './generationTaskError';
import type { WikiDocument } from '@/api/knowledge-wiki';
import type { KnowledgeTaskPage } from '@/api/knowledge-tasks';

defineProps<{ show: boolean; tasks: KnowledgeTaskPage<WikiDocument> }>();
const emit = defineEmits<{ close: []; page: [page: number] }>();
const stageNames = new Set(['queued', 'retrying', 'reading', 'summarizing', 'extracting', 'citing', 'writing', 'publishing', 'organizing', 'ready', 'failed']);
function knownStage(value: string) { return stageNames.has(value) ? value : 'queued'; }
function tagType(status: string): 'info' | 'warning' | 'success' | 'error' | 'default' {
  return status === 'running' ? 'info' : status === 'queued' ? 'warning' : status === 'ready' ? 'success' : status === 'failed' ? 'error' : 'default';
}
</script>

<style scoped>
.task-help { margin: 0 0 16px; color: #7b8494; line-height: 1.6; font-size: 12px; }
.task-summary { display: flex; gap: 16px; padding: 0 0 14px; color: #53627e; font-size: 12px; }
.task-empty { flex: 1; display: grid; place-items: center; padding: 12px; text-align: center; color: #9299a8; }
.task-row { padding: 15px 0; border-top: 1px solid #edf0f5; }
.task-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
.task-heading strong { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; }
.task-heading :deep(.n-tag) { flex: none; }
.task-stage { display: flex; justify-content: space-between; gap: 8px; margin: 9px 0 8px; color: #737f93; font-size: 12px; }
.task-error { margin: 8px 0 0; color: #cf4c53; font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
.task-row small { color: #8995a6; }
.task-pagination { justify-content: center; margin: 16px 0 4px; }
</style>
