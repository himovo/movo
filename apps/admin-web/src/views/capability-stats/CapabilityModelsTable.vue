<template>
  <n-card class="panel-card" :bordered="false">
    <template #header>
      <div class="head-bar">
        <div class="head-left">
          <span class="panel-title">
            <span class="sec-icon" aria-hidden="true"><n-icon :component="CubeOutline" /></span>
            <span>{{ t('capStats.modelsTableTitle') }}</span>
          </span>
          <div class="modality-chips">
            <span v-for="mod in modalities" :key="mod.modality" class="mod-chip">
              {{ modalityLabel(mod.modality) }}
              <strong>{{ formatNum(mod.calls) }}</strong>
            </span>
          </div>
        </div>
        <n-button quaternary size="small" @click="$emit('navigate', '/token-stats')">
          {{ t('capStats.inspectLogs') }} →
        </n-button>
      </div>
    </template>

    <div v-if="models.length" class="table-scroll">
      <table class="clean-table">
        <thead>
          <tr>
            <th>{{ t('legacy.model') }}</th>
            <th>{{ t('capStats.colModality') }}</th>
            <th class="num">{{ t('capStats.colCalls') }}</th>
            <th class="num">Tokens</th>
            <th class="num">{{ t('capStats.colTokenShare') }}</th>
            <th class="num">{{ t('capStats.colCacheHit') }}</th>
            <th class="num">{{ t('capStats.colAvgLatency') }}</th>
            <th v-if="showCost" class="num">{{ t('capStats.colCost') }}</th>
            <th class="num">{{ t('capStats.colSuccessRate') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in models" :key="row.modelId || row.modelName" class="click-row" @click="$emit('navigate', '/token-stats')">
            <td>
              <span class="mono-name">{{ row.modelName }}</span>
            </td>
            <td>
              <n-tag size="small" round :bordered="false">{{ modalityLabel(row.modality) }}</n-tag>
            </td>
            <td class="num bold">{{ formatNum(row.calls) }}</td>
            <td class="num">
              <div class="tok-main">{{ formatNum(row.totalTokens) }}</div>
              <small class="tok-sub">{{ t('tokenStats.promptShort') }} {{ formatNum(row.promptTokens) }} · {{ t('tokenStats.completionShort') }} {{ formatNum(row.completionTokens) }}</small>
            </td>
            <td class="num">{{ row.tokenShare.toFixed(1) }}%</td>
            <td class="num">
              <span :class="{ highlight: (row.cacheHitRate ?? 0) >= 50 }">{{ row.cacheHitRate == null ? '—' : row.cacheHitRate.toFixed(1) + '%' }}</span>
            </td>
            <td class="num muted">{{ formatDuration(row.avgDurationMs) }}</td>
            <td v-if="showCost" class="num">{{ formatCurrencyCosts(row.costsByCurrency || { CNY: 0, USD: 0 }, row.pricedCallsByCurrency || { CNY: 0, USD: 0 }) }}</td>
            <td class="num">
              <n-tag size="small" round :bordered="false" :type="row.successRate < 95 ? 'warning' : 'success'">
                {{ row.successRate.toFixed(1) }}%
              </n-tag>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <div v-else class="empty-box">{{ t('capStats.noInvocations') }}</div>
  </n-card>
</template>

<script setup lang="ts">
import { CubeOutline } from '@vicons/ionicons5';
import { t } from '@/composables/i18n';
import { formatCurrencyCosts } from '@/views/analytics/turnCosts';
import type { ModelAnalyticsItem } from '@/api/capability-analytics';

defineProps<{
  models: ModelAnalyticsItem[];
  modalities: Array<{ modality: string; calls: number; totalTokens: number; models: number }>;
  showCost: boolean;
}>();

defineEmits<{ navigate: [route: string] }>();

function formatNum(value: number) {
  return new Intl.NumberFormat('zh-CN').format(Number(value || 0));
}

function formatDuration(ms: number) {
  if (!ms || ms <= 0) return '—';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

function modalityLabel(modality: string) {
  const key = `capStats.modality.${modality}`;
  const label = t(key);
  return label === key ? modality : label;
}
</script>

<style scoped>
.panel-card {
  border-radius: 12px;
  border: 1px solid #dfe7f3;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04);
}
.panel-card :deep(.n-card-header) { padding: 14px 18px 10px; }
.panel-card :deep(.n-card__content) { padding: 0 18px 16px; }
.head-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.head-left { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.panel-title { color: #0f172a; font-size: 15px; font-weight: 700; display: inline-flex; align-items: center; gap: 7px; }
.sec-icon { width: 22px; height: 22px; border-radius: 6px; display: inline-flex; align-items: center; justify-content: center; font-size: 13px; background: #eef4ff; color: #2563eb; }
.modality-chips { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.mod-chip {
  display: inline-flex; align-items: center; gap: 5px; padding: 2px 9px; border-radius: 999px;
  background: #f1f5f9; color: #475569; font-size: 11.5px; font-variant-numeric: tabular-nums;
}
.mod-chip strong { color: #0f172a; }
.table-scroll { width: 100%; overflow-x: auto; }
.clean-table { width: 100%; border-collapse: collapse; font-size: 13px; font-variant-numeric: tabular-nums; }
.clean-table th {
  text-align: left; padding: 9px 10px; background: #f8fafd; color: #64748b; font-size: 12px; font-weight: 600;
  border-bottom: 1px solid #e6edf7; white-space: nowrap;
}
.clean-table td { padding: 10px; border-bottom: 1px solid #eef2f7; color: #1e293b; vertical-align: middle; }
.clean-table th.num, .clean-table td.num { text-align: right; white-space: nowrap; }
.click-row { cursor: pointer; transition: background-color 0.15s ease; }
.click-row:hover td { background: #f4f8ff; }
.mono-name {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px; font-weight: 600; color: #0f172a;
}
.bold { font-weight: 700; color: #0f172a; }
.muted { color: #64748b; }
.highlight { color: #059669; font-weight: 600; }
.tok-main { font-weight: 600; color: #0f172a; }
.tok-sub { color: #64748b; font-size: 11px; }
.empty-box { padding: 28px; text-align: center; color: #94a3b8; font-size: 13px; }
</style>
