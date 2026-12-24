<template>
  <n-card class="panel-card resources-card" :bordered="false">
    <template #header>
      <div class="panel-header">
        <span class="panel-title">{{ t('dash.res.title') }}</span>
      </div>
    </template>

    <div class="res-grid">
      <button
        v-for="item in resources"
        :key="item.key"
        type="button"
        class="res-tile"
        @click="$emit('navigate', item.route)"
      >
        <div class="res-top">
          <span class="res-name">{{ resourceLabel(item.key) }}</span>
          <span class="growth-pill" :class="{ active: item.recent7d > 0 }">
            {{ item.recent7d > 0 ? t('dash.res.recentBadge', { count: item.recent7d }) : t('dash.res.noNew') }}
          </span>
        </div>
        <div class="res-bottom">
          <strong class="res-total">{{ formatNum(item.total) }}</strong>
          <span class="res-sub">{{ resourceSub(item.key, item.sub) }}</span>
        </div>
      </button>
    </div>
  </n-card>
</template>

<script setup lang="ts">
import { t } from '@/composables/i18n';
import type { DashboardResourceCard } from './dashboardTypes';

defineProps<{
  resources: DashboardResourceCard[];
}>();

defineEmits<{ navigate: [route: string] }>();

function formatNum(val: number) {
  return new Intl.NumberFormat('zh-CN').format(Number(val || 0));
}

function resourceLabel(key: DashboardResourceCard['key']): string {
  const map: Record<DashboardResourceCard['key'], () => string> = {
    users: () => t('dash.res.users'),
    knowledgeDocs: () => t('dash.res.knowledgeDocs'),
    wikiGraph: () => t('dash.res.wikiGraph'),
    skills: () => t('dash.res.skills'),
    plugins: () => t('dash.res.plugins'),
    tools: () => t('dash.res.tools'),
    models: () => t('dash.res.models'),
  };
  return map[key]();
}

function resourceSub(key: DashboardResourceCard['key'], count: number): string {
  const map: Record<DashboardResourceCard['key'], () => string> = {
    users: () => t('dash.res.usersSub', { count }),
    knowledgeDocs: () => t('dash.res.knowledgeDocsSub', { count }),
    wikiGraph: () => t('dash.res.wikiGraphSub', { count }),
    skills: () => t('dash.res.skillsSub', { count }),
    plugins: () => t('dash.res.pluginsSub', { count }),
    tools: () => t('dash.res.toolsSub', { count }),
    models: () => t('dash.res.modelsSub', { count }),
  };
  return map[key]();
}
</script>

<style scoped>
.panel-card {
  border-radius: 12px;
  border: 1px solid #dfe7f3;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04);
}
.panel-card :deep(.n-card-header) {
  padding: 11px 16px 7px;
}
.panel-card :deep(.n-card__content) {
  padding: 0 16px 13px;
}
.panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.panel-title {
  color: #0f172a;
  font-size: 14px;
  font-weight: 700;
}
.res-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}
.res-tile {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid #e6edf7;
  background: #fafcff;
  text-align: left;
  cursor: pointer;
  transition: border-color 0.16s ease, background 0.16s ease;
}
.res-tile:hover {
  border-color: #bfd2f8;
  background: #f3f8ff;
}
.res-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.res-name {
  color: #475569;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.growth-pill {
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 600;
  background: #f1f5f9;
  color: #64748b;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.growth-pill.active {
  background: #ecfdf5;
  color: #059669;
}
.res-bottom {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 6px;
}
.res-total {
  color: #0f172a;
  font-size: 19px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.res-sub {
  color: #64748b;
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-variant-numeric: tabular-nums;
}

@media (max-width: 1180px) {
  .res-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
