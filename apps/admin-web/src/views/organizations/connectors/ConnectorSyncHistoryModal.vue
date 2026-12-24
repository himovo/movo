<template>
  <n-modal :show="show" preset="card" :title="t('connectors.history.title')" style="width: 760px" @update:show="emit('update:show', $event)">
    <n-spin class="admin-dialog-spin" :show="loading">
      <n-empty v-if="!loading && !runs.length" :description="t('connectors.syncState.never')" />
      <div v-else class="history-list">
        <div v-for="run in runs" :key="run.id" class="history-item">
          <div class="history-top">
            <n-space :size="8" align="center">
              <n-tag size="small" :type="statusType(run.status)">
                {{ statusText(run.status) }}
              </n-tag>
              <n-tag size="small" :bordered="false">
                {{ run.trigger === 'scheduled' ? t('connectors.history.triggerScheduled') : t('connectors.history.triggerManual') }}
              </n-tag>
              <span class="history-time">{{ formatAdminDateTime(run.startedAt, '-') }}</span>
            </n-space>
          </div>
          <div class="history-stats">
            {{ formatSummary(run.stats) }}
          </div>
          <div v-if="run.error" class="history-error">{{ run.error }}</div>
        </div>
      </div>
    </n-spin>
  </n-modal>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue';
import { NEmpty, NModal, NSpace, NSpin, NTag } from 'naive-ui';
import { fetchConnectorSyncRuns, type SyncRunItem } from '@/api/connectors';
import { t } from '@/composables/i18n';
import { formatAdminDateTime } from '@/composables/adminTimezone';

const props = defineProps<{
  show: boolean;
  connectorId: string;
}>();

const emit = defineEmits<{
  (event: 'update:show', value: boolean): void;
}>();

const loading = ref(false);
const runs = ref<SyncRunItem[]>([]);

function statusType(status: string): 'success' | 'warning' | 'error' | 'info' {
  if (status === 'succeeded') return 'success';
  if (status === 'completed_with_errors') return 'warning';
  if (status === 'failed') return 'error';
  return 'info';
}

function statusText(status: string) {
  if (status === 'succeeded') return t('connectors.syncState.succeeded');
  if (status === 'completed_with_errors') return t('connectors.syncState.completed_with_errors');
  if (status === 'failed') return t('connectors.syncState.failed');
  if (status === 'running') return t('connectors.syncState.running');
  return status;
}

function formatSummary(stats: Record<string, unknown>) {
  return t('connectors.syncSummary.line', {
    dc: Number(stats.departmentsCreated || 0),
    du: Number(stats.departmentsUpdated || 0),
    uc: Number(stats.usersCreated || 0),
    ul: Number(stats.usersLinked || 0),
    uu: Number(stats.usersUpdated || 0),
    ud: Number(stats.usersDeactivated || 0),
  });
}

watch(
  () => [props.show, props.connectorId] as const,
  async ([visible, id]) => {
    if (!visible || !id) return;
    loading.value = true;
    try {
      runs.value = await fetchConnectorSyncRuns(id);
    } finally {
      loading.value = false;
    }
  },
);
</script>

<style scoped>
.history-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-height: 440px;
  overflow-y: auto;
}
.history-item {
  padding: 12px 14px;
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  background: #f8fafc;
}
.history-time {
  font-size: 12px;
  color: #64748b;
}
.history-stats {
  margin-top: 6px;
  font-size: 13px;
  color: #1e293b;
}
.history-error {
  margin-top: 6px;
  font-size: 12px;
  color: #dc2626;
}
</style>
