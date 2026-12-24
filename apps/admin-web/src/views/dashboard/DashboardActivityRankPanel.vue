<template>
  <n-card class="panel-card feed-rank-card" :bordered="false">
    <template #header>
      <div class="feed-header">
        <div class="feed-tabs" role="tablist">
          <button
            type="button"
            class="feed-tab"
            :class="{ active: panelTab === 'ops' }"
            @click="panelTab = 'ops'"
          >
            {{ t('dash.feed.tabOps') }}
          </button>
          <button
            type="button"
            class="feed-tab"
            :class="{ active: panelTab === 'ranks' }"
            @click="panelTab = 'ranks'"
          >
            {{ t('dash.feed.tabRanks') }}
          </button>
        </div>

        <n-button
          text
          type="primary"
          size="tiny"
          @click="$emit('navigate', panelTab === 'ops' ? '/system-audit' : '/capability-stats')"
        >
          {{ panelTab === 'ops' ? t('dash.feed.openAudit') : t('dash.feed.openRanks') }} →
        </n-button>
      </div>
    </template>

    <div v-if="panelTab === 'ops'" class="ops-container">
      <div v-if="operations.length" class="ops-list">
        <button
          v-for="op in operations"
          :key="op.id"
          type="button"
          class="op-row"
          @click="$emit('navigate', '/system-audit')"
        >
          <span class="op-dot" :class="op.result === 'failed' ? 'is-failed' : 'is-ok'" />
          <div class="op-main">
            <div class="op-line1">
              <strong class="op-actor">{{ op.actor || t('dash.feed.systemActor') }}</strong>
              <span class="op-action">{{ formatAction(op.action) }}</span>
              <span class="op-mod">{{ op.module }}</span>
            </div>
            <div class="op-line2">
              <span class="op-target" :title="op.target">{{ op.target }}</span>
              <span class="op-time">{{ formatTime(op.occurredAt) }}</span>
            </div>
          </div>
        </button>
      </div>
      <div v-else class="empty-box">{{ t('dash.feed.emptyOps') }}</div>
    </div>

    <div v-else class="ranks-container">
      <div class="rank-pills" role="tablist">
        <button
          v-for="rt in rankTabs"
          :key="rt.key"
          type="button"
          class="rank-pill"
          :class="{ active: rankMode === rt.key }"
          @click="rankMode = rt.key"
        >
          {{ rt.label }}
        </button>
      </div>

      <div v-if="rankRows.length" class="rank-list">
        <div v-for="(row, idx) in rankRows" :key="row.key" class="rank-row">
          <span class="rank-idx" :class="{ top: idx < 3 }">{{ idx + 1 }}</span>
          <div class="rank-content">
            <div class="rank-meta">
              <span class="rank-name" :title="row.name">{{ row.name }}</span>
              <strong class="rank-val" :class="{ alert: rankMode === 'failures' }">{{ row.metric }}</strong>
            </div>
            <div class="rank-track">
              <div
                class="rank-fill"
                :class="{ alert: rankMode === 'failures' }"
                :style="{ width: `${row.pct}%` }"
              />
            </div>
          </div>
        </div>
      </div>
      <div v-else class="empty-box">{{ t('dash.rank.empty') }}</div>
    </div>
  </n-card>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { t, useLocale } from '@/composables/i18n';
import { formatAdminShortDateTime } from '@/composables/adminTimezone';
import { compactNumberUnits } from '@/locales/compactNumberUnits';
import type { DashboardAuditItem, DashboardRankings } from './dashboardTypes';

type RankMode = 'skills' | 'tools' | 'failures' | 'models';

const props = defineProps<{
  operations: DashboardAuditItem[];
  rankings: DashboardRankings;
}>();

defineEmits<{ navigate: [route: string] }>();

const { locale } = useLocale();
const panelTab = ref<'ops' | 'ranks'>('ops');
const rankMode = ref<RankMode>('skills');

const rankTabs = computed(() => [
  { key: 'skills' as const, label: t('dash.rank.skills') },
  { key: 'tools' as const, label: t('dash.rank.tools') },
  { key: 'failures' as const, label: t('dash.rank.failures') },
  { key: 'models' as const, label: t('dash.rank.models') },
]);

function formatAction(action: string): string {
  const map: Record<string, () => string> = {
    create_or_execute: () => t('legacy.create_execute'),
    update: () => t('legacy.update'),
    delete: () => t('legacy.delete'),
    create: () => t('legacy.create'),
    copy: () => t('legacy.copy'),
    enable: () => t('legacy.active'),
    disable: () => t('legacy.disabled'),
    assign: () => t('legacy.assign_position_role'),
    bulk_assign: () => t('legacy.bulk_assign_position_roles'),
  };
  return map[action] ? map[action]() : action;
}

function formatTime(iso: string): string {
  return formatAdminShortDateTime(iso, '—');
}

function formatCompact(value: number): string {
  const n = Number(value || 0);
  if (locale.value === 'en-US') {
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
    if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
    return String(n);
  }
  if (n >= 100_000_000) return `${(n / 100_000_000).toFixed(1)}${compactNumberUnits.hundredMillion}`;
  if (n >= 10_000) return `${(n / 10_000).toFixed(1)}${compactNumberUnits.tenThousand}`;
  return String(n);
}

const rankRows = computed(() => {
  if (rankMode.value === 'skills') {
    const items = props.rankings.skills;
    const max = Math.max(1, ...items.map((i) => i.calls));
    return items.map((i) => ({
      key: i.id || i.name,
      name: i.name,
      metric: t('dash.rank.selected', { count: i.calls }),
      pct: Math.max(8, Math.round((i.calls / max) * 100)),
    }));
  }
  if (rankMode.value === 'tools') {
    const items = props.rankings.tools;
    const max = Math.max(1, ...items.map((i) => i.calls));
    return items.map((i) => ({
      key: i.name,
      name: i.name,
      metric: t('dash.rank.callsUnit', { count: i.calls }),
      pct: Math.max(8, Math.round((i.calls / max) * 100)),
    }));
  }
  if (rankMode.value === 'failures') {
    const items = props.rankings.failures;
    const max = Math.max(1, ...items.map((i) => i.failedCalls));
    return items.map((i) => ({
      key: i.name,
      name: i.name,
      metric: t('dash.rank.failedUnit', { count: i.failedCalls }),
      pct: Math.max(8, Math.round((i.failedCalls / max) * 100)),
    }));
  }
  const items = props.rankings.models;
  const max = Math.max(1, ...items.map((i) => i.totalTokens));
  return items.map((i) => ({
    key: i.modelId,
    name: i.modelName || i.modelId,
    metric: formatCompact(i.totalTokens),
    pct: Math.max(8, Math.round((i.totalTokens / max) * 100)),
  }));
});
</script>

<style scoped>
.panel-card {
  height: 100%;
  border-radius: 12px;
  border: 1px solid #dfe7f3;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04);
}
.panel-card :deep(.n-card-header) {
  padding: 11px 16px 8px;
}
.panel-card :deep(.n-card__content) {
  padding: 0 16px 13px;
}
.feed-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.feed-tabs, .rank-pills {
  display: inline-flex;
  padding: 2px;
  border-radius: 8px;
  background: #f1f5f9;
  gap: 2px;
}
.feed-tab, .rank-pill {
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #64748b;
  font-size: 12px;
  font-weight: 600;
  padding: 3px 9px;
  cursor: pointer;
}
.feed-tab.active, .rank-pill.active {
  background: #ffffff;
  color: #2563eb;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.06);
}
.ops-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.op-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  width: 100%;
  padding: 7px 9px;
  border-radius: 8px;
  border: 1px solid #edf2f8;
  background: #fafcff;
  text-align: left;
  cursor: pointer;
}
.op-row:hover {
  border-color: #bfd2f8;
  background: #f3f8ff;
}
.op-dot {
  width: 7px;
  height: 7px;
  margin-top: 5px;
  border-radius: 999px;
  flex: 0 0 auto;
}
.op-dot.is-ok { background: #10b981; }
.op-dot.is-failed { background: #ef4444; }
.op-main { flex: 1; min-width: 0; }
.op-line1 {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
}
.op-actor {
  color: #0f172a;
  font-weight: 600;
  max-width: 110px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.op-action { color: #2563eb; font-weight: 600; white-space: nowrap; }
.op-mod {
  margin-left: auto;
  color: #64748b;
  font-size: 11px;
  white-space: nowrap;
}
.op-line2 {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 2px;
  font-size: 11px;
  color: #64748b;
}
.op-target {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.op-time { flex: 0 0 auto; font-variant-numeric: tabular-nums; }
.ranks-container {
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.rank-pills { width: 100%; justify-content: space-between; }
.rank-pill { flex: 1; text-align: center; padding: 3px 4px; font-size: 11.5px; }
.rank-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.rank-row {
  display: flex;
  align-items: center;
  gap: 9px;
}
.rank-idx {
  width: 20px;
  height: 20px;
  border-radius: 6px;
  background: #f1f5f9;
  color: #64748b;
  font-size: 11px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
}
.rank-idx.top { background: #dbeafe; color: #1d4ed8; }
.rank-content { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.rank-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
}
.rank-name {
  color: #1e293b;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rank-val { color: #0f172a; font-variant-numeric: tabular-nums; white-space: nowrap; }
.rank-val.alert { color: #dc2626; }
.rank-track {
  height: 5px;
  border-radius: 999px;
  background: #eef2f7;
  overflow: hidden;
}
.rank-fill {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #3b82f6 0%, #2563eb 100%);
}
.rank-fill.alert {
  background: linear-gradient(90deg, #f87171 0%, #dc2626 100%);
}
.panel-card :deep(.n-card__content:has(.empty-box)),
.ops-container:has(> .empty-box),
.ranks-container:has(> .empty-box) {
  display: flex;
  flex-direction: column;
  flex: 1;
}
.empty-box {
  flex: 1;
  min-height: 140px;
  display: grid;
  place-items: center;
  color: #94a3b8;
  font-size: 12.5px;
}
</style>
