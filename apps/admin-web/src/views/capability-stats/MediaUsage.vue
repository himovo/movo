<script setup lang="ts">
import { VideocamOutline } from '@vicons/ionicons5';
import type { MediaUsageItem } from '@/api/capability-analytics';
import { t } from '@/composables/i18n';

defineProps<{ rows: MediaUsageItem[] | null; showCost: boolean }>();

function quantity(row: MediaUsageItem, value: number | null) {
  if (value == null) return '—';
  return `${value.toLocaleString()} ${t(row.kind === 'image' ? 'media.images' : 'media.seconds')}`;
}
</script>

<template>
  <n-card class="panel-card" :bordered="false">
    <template #header>
      <span class="panel-title">
        <span class="sec-icon" aria-hidden="true"><n-icon :component="VideocamOutline" /></span>
        <span>{{ t('capStats.mediaUsage') }}</span>
      </span>
      <span class="note">{{ t('capStats.includesTests') }}</span>
    </template>
    <div v-if="rows === null" class="empty-box">{{ t('capStats.mediaUnavailable') }}</div>
    <div v-else-if="rows.length" class="table-scroll">
      <table class="clean-table">
        <thead>
          <tr>
            <th>{{ t('media.model') }}</th>
            <th>{{ t('media.resolution') }}</th>
            <th class="num">{{ t('media.count') }}</th>
            <th class="num">{{ t('media.in') }}</th>
            <th class="num">{{ t('media.out') }}</th>
            <template v-if="showCost">
              <th class="num">{{ t('media.unit') }}</th>
              <th class="num">{{ t('media.cost') }}</th>
              <th class="num">{{ t('media.unpriced') }}</th>
            </template>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="JSON.stringify([row.modelId, row.model, row.kind, row.resolution, row.currency, row.unit])">
            <td class="mono-name">{{ row.model }}</td>
            <td>{{ row.resolution || '—' }}</td>
            <td class="num">{{ row.count.toLocaleString() }}</td>
            <td class="num">{{ quantity(row, row.inputs) }}</td>
            <td class="num">{{ quantity(row, row.outputs) }}</td>
            <template v-if="showCost">
              <td class="num">{{ row.unit ? t('media.' + row.unit) : '—' }}</td>
              <td class="num">
                {{ row.count === row.unpriced || row.cost == null ? '—' : row.currency + ' ' + Number(row.cost.toFixed(8)) }}
              </td>
              <td class="num">{{ row.unpriced }}</td>
            </template>
          </tr>
        </tbody>
      </table>
    </div>
    <div v-else class="empty-box">{{ t('capStats.noInvocations') }}</div>
  </n-card>
</template>
<style scoped>
.panel-card {
  border-radius: 12px;
  border: 1px solid #dfe7f3;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04);
}
.panel-card :deep(.n-card-header) { padding: 14px 18px 10px; }
.panel-card :deep(.n-card__content) { padding: 0 18px 16px; }
.panel-title { color: #0f172a; font-size: 15px; font-weight: 700; display: inline-flex; align-items: center; gap: 7px; vertical-align: middle; }
.sec-icon { width: 22px; height: 22px; border-radius: 6px; display: inline-flex; align-items: center; justify-content: center; font-size: 13px; background: #f5f3ff; color: #7c3aed; }
.table-scroll { width: 100%; overflow: auto; max-height: 420px; }
.clean-table { width: 100%; border-collapse: collapse; font-size: 13px; font-variant-numeric: tabular-nums; }
.clean-table th {
  text-align: left; padding: 9px 10px; background: #f8fafd; color: #64748b; font-size: 12px; font-weight: 600;
  border-bottom: 1px solid #e6edf7; white-space: nowrap;
}
.clean-table td { padding: 10px; border-bottom: 1px solid #eef2f7; color: #1e293b; vertical-align: middle; }
.clean-table th.num, .clean-table td.num { text-align: right; white-space: nowrap; }
.mono-name {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px; font-weight: 600; color: #0f172a;
}
.empty-box { padding: 28px; text-align: center; color: #94a3b8; font-size: 13px; }
.note { margin-left: 10px; font-size: 12px; color: #64748b; font-weight: 400; }
</style>
