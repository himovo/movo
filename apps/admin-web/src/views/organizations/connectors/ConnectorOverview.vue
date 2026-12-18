<template>
  <div class="metrics-row">
    <n-card v-for="metric in metrics" :key="metric.key" class="metric-card" :bordered="false" size="small">
      <div class="metric-main">
        <span class="metric-icon" :class="`metric-icon-${metric.key}`">
          <svg v-if="metric.key === 'total'" viewBox="0 0 24 24">
            <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
            <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
          </svg>
          <svg v-else-if="metric.key === 'sso'" viewBox="0 0 24 24">
            <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
            <path d="m9 12 2 2 4-4" />
          </svg>
          <svg v-else-if="metric.key === 'directory'" viewBox="0 0 24 24">
            <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
            <circle cx="9" cy="7" r="4" />
            <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
            <path d="M16 3.13a4 4 0 0 1 0 7.75" />
          </svg>
          <svg v-else viewBox="0 0 24 24">
            <rect x="3" y="7" width="18" height="12" rx="3" />
            <path d="M12 3v4M9 13h.01M15 13h.01" />
          </svg>
        </span>
        <div class="metric-body">
          <div class="metric-label">{{ metric.label }}</div>
          <div class="metric-value">{{ metric.value }}</div>
        </div>
      </div>
      <div class="metric-note">{{ metric.note }}</div>
    </n-card>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { NCard } from 'naive-ui';
import type { ConnectorItem } from '@/api/connectors';
import { t } from '@/composables/i18n';

const props = defineProps<{ connectors: ConnectorItem[] }>();

const metrics = computed(() => {
  const list = props.connectors;
  const ssoEnabled = list.filter((item) => item.enabled && item.sso.enabled).length;
  const dirEnabled = list.filter((item) => item.enabled && item.directory.enabled).length;
  const botOnline = list.filter(
    (item) =>
      item.enabled &&
      item.bot.enabled &&
      ['connected', 'webhook_active'].includes(item.bot.runtimeStatus?.state || ''),
  ).length;
  return [
    { key: 'total', label: t('connectors.metrics.total'), value: list.length, note: t('connectors.metrics.totalNote') },
    { key: 'sso', label: t('connectors.metrics.sso'), value: ssoEnabled, note: t('connectors.metrics.ssoNote') },
    { key: 'directory', label: t('connectors.metrics.directory'), value: dirEnabled, note: t('connectors.metrics.directoryNote') },
    { key: 'bot', label: t('connectors.metrics.bot'), value: botOnline, note: t('connectors.metrics.botNote') },
  ];
});
</script>

<style scoped>
.metrics-row {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
  padding: 12px 12px 0;
}
.metric-card {
  border: 1px solid #e6ebf5;
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 4px 12px rgba(29, 54, 110, 0.04);
}
.metric-main {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}
.metric-label {
  color: #606f8a;
  font-size: 12px;
  line-height: 1.3;
}
.metric-value {
  margin-top: 4px;
  color: #0f1f45;
  font-size: 24px;
  font-weight: 600;
  line-height: 1.1;
}
.metric-note {
  margin-top: 6px;
  color: #708099;
  font-size: 12px;
}
.metric-icon {
  width: 44px;
  height: 44px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  flex-shrink: 0;
}
.metric-icon svg {
  width: 20px;
  height: 20px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.metric-icon-total {
  color: #2d63ff;
  background: #eaf0ff;
}
.metric-icon-sso {
  color: #0f9964;
  background: #e8f8ef;
}
.metric-icon-directory {
  color: #d9860a;
  background: #fff2df;
}
.metric-icon-bot {
  color: #7456e0;
  background: #f0ebff;
}
@media (max-width: 1200px) {
  .metrics-row {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (max-width: 640px) {
  .metrics-row {
    grid-template-columns: 1fr;
  }
}
</style>
