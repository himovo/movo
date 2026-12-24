<template>
  <div class="graph-task-list">
    <n-button size="small" quaternary @click="emit('refresh')"><template #icon><n-icon><RefreshOutline /></n-icon></template>{{ t('wiki.refresh') }}</n-button>
    <n-empty v-if="!tasks.items.length" :description="t('graph.noTasks')" />
    <div v-for="doc in tasks.items" :key="doc.id" class="graph-task-row">
      <strong>{{ doc.name }}</strong><span>{{ t(`wiki.status.${doc.status}`) }} · {{ t(`graph.stage.${doc.stage || doc.status}`) }}</span>
      <n-progress v-if="doc.status === 'queued' || doc.status === 'running'" type="line" :percentage="doc.progress" :show-indicator="false" />
      <small v-if="doc.status === 'ready'">{{ t('graph.taskCount', { nodes: doc.nodeCount, facts: doc.factCount }) }}</small>
      <small v-if="doc.error" class="task-error">{{ generationTaskError(doc.error) }}</small>
      <n-button v-if="doc.status === 'cleanup_failed'" size="tiny" secondary @click="retryCleanup(doc.id)"><template #icon><n-icon><RefreshOutline /></n-icon></template>{{ t('graph.retryCleanup') }}</n-button>
    </div>
    <n-pagination v-if="tasks.total > tasks.pageSize" class="graph-task-pagination" :page="tasks.page" :page-count="Math.ceil(tasks.total / tasks.pageSize)" size="small" @update:page="emit('page', $event)" />
  </div>
</template>

<script setup lang="ts">
import { NButton, NEmpty, NIcon, NPagination, NProgress, useMessage } from 'naive-ui';
import { RefreshOutline } from '@vicons/ionicons5';
import { retryGraphCleanup, type GraphDocument } from '@/api/knowledge-graph';
import type { KnowledgeTaskPage } from '@/api/knowledge-tasks';
import { t } from '@/composables/i18n';
import { generationTaskError } from './generationTaskError';
defineProps<{ tasks: KnowledgeTaskPage<GraphDocument> }>();
const emit = defineEmits<{ refresh: []; page: [page: number] }>();
const message = useMessage();
async function retryCleanup(documentId: string) {
  try {
    await retryGraphCleanup(documentId);
    emit('refresh');
  } catch {
    message.error(t('graph.cleanupRetryFailed'));
  }
}
</script>

<style scoped>
.graph-task-list :deep(.n-empty) { flex: 1; justify-content: center; }
.graph-task-list { min-height: 100%; display: flex; flex-direction: column; gap: 12px; }
.graph-task-row { display: flex; flex-direction: column; gap: 5px; padding: 12px; border: 1px solid #e8ecf3; border-radius: 9px; }
.graph-task-row strong { font-size: 13px; overflow-wrap: anywhere; }
.graph-task-row span, .graph-task-row small { color: #738099; font-size: 12px; }
.graph-task-row .task-error { color: #d75959; }
.graph-task-pagination { justify-content: center; margin: 8px 0; }
</style>
