<template>
  <div class="cap-stats-page">
    <n-spin class="admin-state-spin" :show="loading">
      <div class="toolbar-row">
        <p class="subtitle">{{ t('capStats.pageSubtitle') }}</p>
        <div class="toolbar-actions">
          <div class="period-switch" role="tablist">
            <button
              v-for="d in ([1, 7, 30, 365] as const)"
              :key="d"
              type="button"
              class="period-btn"
              :class="{ active: days === d }"
              @click="selectDays(d)"
            >
              {{
                d === 1
                  ? t('capStats.period24h')
                  : d === 7
                    ? t('capStats.period7d')
                    : d === 30
                      ? t('capStats.period30d')
                      : t('capStats.period1y')
              }}
            </button>
          </div>
          <n-button secondary size="small" :loading="loading" @click="loadData">
            <template #icon><n-icon :component="RefreshOutline" /></template>
            {{ t('legacy.refresh') }}
          </n-button>
          <n-button type="primary" secondary size="small" @click="go('/token-stats')">
            <template #icon><n-icon :component="ListOutline" /></template>
            {{ t('capStats.inspectLogs') }} →
          </n-button>
        </div>
      </div>

      <section v-if="data" class="kpi-grid">
        <article class="kpi-card">
          <div class="kpi-top">
            <span class="kpi-label-wrap">
              <span class="kpi-icon tone-cyan" aria-hidden="true"><n-icon :component="PeopleOutline" /></span>
              <span class="kpi-label">{{ t('dash.kpi.activeUsers') }}</span>
            </span>
            <span v-if="data.summary.usersDeltaPct !== null" class="delta" :class="data.summary.usersDeltaPct >= 0 ? 'up' : 'down'">
              {{ data.summary.usersDeltaPct >= 0 ? '+' : '' }}{{ data.summary.usersDeltaPct }}%
            </span>
          </div>
          <strong class="kpi-val">{{ formatNum(data.summary.activeUsers) }}</strong>
          <span class="kpi-sub">
            {{
              t('capStats.kpi.activeUsersSub', {
                enabled: data.adoption?.enabledUsers ?? 0,
                rate: data.adoption?.penetrationRate == null ? '—' : `${data.adoption.penetrationRate}%`,
              })
            }}
          </span>
        </article>

        <article class="kpi-card">
          <div class="kpi-top">
            <span class="kpi-label-wrap">
              <span class="kpi-icon tone-blue" aria-hidden="true"><n-icon :component="BusinessOutline" /></span>
              <span class="kpi-label">{{ t('capStats.kpi.deptCoverage') }}</span>
            </span>
          </div>
          <strong class="kpi-val">
            {{ data.adoption ? `${data.adoption.activeDepartments} / ${data.adoption.totalDepartments}` : formatNum(data.summary.activeDepartments) }}
          </strong>
          <span class="kpi-sub">
            {{
              t('capStats.kpi.deptCoverageSub', {
                sessions: formatNum(data.summary.sessions ?? 0),
                tasks: formatNum(data.summary.tasks ?? 0),
              })
            }}
          </span>
        </article>

        <article class="kpi-card">
          <div class="kpi-top">
            <span class="kpi-label-wrap">
              <span class="kpi-icon tone-indigo" aria-hidden="true"><n-icon :component="PulseOutline" /></span>
              <span class="kpi-label">{{ t('capStats.metricCalls') }}</span>
            </span>
            <span v-if="data.summary.callsDeltaPct !== null" class="delta" :class="data.summary.callsDeltaPct >= 0 ? 'up' : 'down'">
              {{ data.summary.callsDeltaPct >= 0 ? '+' : '' }}{{ data.summary.callsDeltaPct }}%
            </span>
          </div>
          <strong class="kpi-val">{{ formatNum(data.summary.calls) }}</strong>
          <span class="kpi-sub">
            {{
              t('capStats.kpi.callsAndTasksSub', {
                taskRate: data.summary.taskSuccessRate == null ? '—' : `${data.summary.taskSuccessRate}%`,
                failed: data.summary.failedCalls,
              })
            }}
          </span>
        </article>

        <article class="kpi-card">
          <div class="kpi-top">
            <span class="kpi-label-wrap">
              <span class="kpi-icon tone-amber" aria-hidden="true"><n-icon :component="LayersOutline" /></span>
              <span class="kpi-label">{{ t('legacy.total_tokens') }}</span>
            </span>
            <span v-if="data.summary.tokensDeltaPct !== null" class="delta" :class="data.summary.tokensDeltaPct >= 0 ? 'up' : 'down'">
              {{ data.summary.tokensDeltaPct >= 0 ? '+' : '' }}{{ data.summary.tokensDeltaPct }}%
            </span>
          </div>
          <strong class="kpi-val">{{ formatCompact(data.summary.totalTokens) }}</strong>
          <span class="kpi-sub">
            {{ t('tokenStats.promptShort') }} {{ formatCompact(data.summary.promptTokens) }} · {{ t('tokenStats.completionShort') }} {{ formatCompact(data.summary.completionTokens) }}
          </span>
        </article>

        <article class="kpi-card">
          <div class="kpi-top">
            <span class="kpi-label-wrap">
              <span class="kpi-icon tone-emerald" aria-hidden="true"><n-icon :component="FlashOutline" /></span>
              <span class="kpi-label">{{ t((data.summary.cacheCoverage ?? 0) < 50 && data.summary.cacheHitRate != null ? 'stats.sampleRate' : 'capStats.cacheHitRate') }}</span>
            </span>
          </div>
          <strong class="kpi-val">{{ data.summary.cacheHitRate == null ? '—' : `${data.summary.cacheHitRate.toFixed(1)}%` }}</strong>
          <span class="kpi-sub">
            {{
              t('dash.cacheSample', {
                coverage: data.summary.cacheCoverage == null ? '—' : `${data.summary.cacheCoverage}%`,
                count: formatCompact(data.summary.cachedTokens),
              })
            }}
          </span>
        </article>

        <article class="kpi-card">
          <div class="kpi-top">
            <span class="kpi-label-wrap">
              <span class="kpi-icon tone-violet" aria-hidden="true"><n-icon :component="ExtensionPuzzleOutline" /></span>
              <span class="kpi-label">{{ t('capStats.capabilityInvocations') }}</span>
            </span>
          </div>
          <strong class="kpi-val">{{ formatNum(totalCapInvocations) }}</strong>
          <span class="kpi-sub">
            {{
              t('stats.detail', {
                cap: formatNum(totalCapInvocations),
                know: formatNum(totalKnowledgeHits),
                sb: formatNum(data.sandbox.executionCalls),
              })
            }}
          </span>
        </article>
      </section>

      <div v-if="data" class="sections-stack">
        <PlatformTimeSeriesCard
          v-if="data.timeSeries"
          :time-series="data.timeSeries"
          :summary="data.summary"
          :total-capabilities="totalCapInvocations"
        />

        <div v-if="data.adoption && data.clients" class="grid-split">
          <CommunityAdoptionPanel class="span-8" :adoption="data.adoption" @navigate="go" />
          <CommunityClientsCard class="span-4" :clients="data.clients" />
        </div>

        <CapabilityWorkloadBreakdown
          :breakdown="data.usageBreakdown"
          :modalities="data.modalities"
          :summary="data.summary"
        />

        <CapabilityModelsTable
          :models="data.models"
          :modalities="data.modalities"
          :show-cost="data.permissions.cost"
          @navigate="go"
        />

        <MediaUsage v-if="data.mediaUsage !== undefined" :rows="data.mediaUsage" :show-cost="data.permissions.cost" />

        <div class="grid-split">
          <CapabilityResourcesPanel
            class="span-8"
            :skills="data.skills"
            :tools="data.tools"
            :plugins="data.plugins"
            @navigate="go"
          />
          <DashboardEnginesCard
            class="span-4"
            :sandbox="data.sandbox"
            :knowledge="data.knowledge"
            @navigate="go"
          />
        </div>
      </div>
    </n-spin>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useMessage } from 'naive-ui';
import {
  BusinessOutline,
  ExtensionPuzzleOutline,
  FlashOutline,
  LayersOutline,
  ListOutline,
  PeopleOutline,
  PulseOutline,
  RefreshOutline,
} from '@vicons/ionicons5';
import { t, useLocale } from '@/composables/i18n';
import { compactNumberUnits } from '@/locales/compactNumberUnits';
import { fetchCapabilityAnalytics, type CapabilityAnalyticsResponse } from '@/api/capability-analytics';
import DashboardEnginesCard from '@/views/dashboard/DashboardEnginesCard.vue';
import PlatformTimeSeriesCard from './PlatformTimeSeriesCard.vue';
import CommunityAdoptionPanel from './CommunityAdoptionPanel.vue';
import CommunityClientsCard from './CommunityClientsCard.vue';
import CapabilityWorkloadBreakdown from './CapabilityWorkloadBreakdown.vue';
import MediaUsage from './MediaUsage.vue';
import CapabilityModelsTable from './CapabilityModelsTable.vue';
import CapabilityResourcesPanel from './CapabilityResourcesPanel.vue';

const router = useRouter();
const message = useMessage();
const { locale } = useLocale();
const days = ref<1 | 7 | 30 | 365>(7);
const loading = ref(false);
const data = ref<CapabilityAnalyticsResponse | null>(null);

const totalCapInvocations = computed(() => {
  if (!data.value) return 0;
  return data.value.skills.invocations + data.value.tools.invocations + data.value.plugins.invocations;
});

const totalKnowledgeHits = computed(() => {
  if (!data.value) return 0;
  return (
    data.value.knowledge.retrievalCalls +
    data.value.knowledge.wiki.questionHits +
    data.value.knowledge.graph.questionHits
  );
});

function formatNum(value: number) {
  return new Intl.NumberFormat('zh-CN').format(Number(value || 0));
}

function formatCompact(value: number) {
  const n = Number(value || 0);
  if (locale.value === 'en-US') {
    if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
    if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
    return formatNum(n);
  }
  if (n >= 100_000_000) return `${(n / 100_000_000).toFixed(1)} ${compactNumberUnits.hundredMillion}`;
  if (n >= 10_000) return `${(n / 10_000).toFixed(1)} ${compactNumberUnits.tenThousand}`;
  return formatNum(n);
}

function selectDays(next: 1 | 7 | 30 | 365) {
  if (days.value === next) return;
  days.value = next;
  void loadData();
}

let requestId = 0;
async function loadData() {
  const id = ++requestId;
  if (data.value?.periodDays !== days.value) data.value = null;
  loading.value = true;
  try {
    const result = await fetchCapabilityAnalytics(days.value);
    if (id === requestId) data.value = result;
  } catch {
    if (id !== requestId) return;
    data.value = null;
    message.error(t('dash.reportUnavailable'));
  } finally {
    if (id === requestId) loading.value = false;
  }
}

function go(path: string) {
  router.push(path);
}

onMounted(loadData);
</script>

<style scoped>
.cap-stats-page {
  height: calc(100vh - 64px);
  overflow-y: auto;
  padding: 14px 20px 22px;
  background: #f4f7fb;
}
.toolbar-row {
  display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 12px;
}
.subtitle { margin: 0; color: #64748b; font-size: 13px; }
.toolbar-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.period-switch { display: inline-flex; padding: 3px; border-radius: 9px; background: #e8eef7; gap: 3px; }
.period-btn {
  border: 0; border-radius: 7px; background: transparent; color: #475569; font-size: 12.5px; font-weight: 600;
  padding: 4px 12px; cursor: pointer;
}
.period-btn.active { background: #ffffff; color: #2563eb; box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08); }
.kpi-grid {
  display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 12px; margin-bottom: 14px;
}
.kpi-card {
  display: flex; flex-direction: column; justify-content: space-between; min-height: 102px; padding: 13px 15px;
  border: 1px solid #dfe7f3; border-radius: 12px; background: #ffffff; box-shadow: 0 1px 2px rgba(15, 23, 42, 0.03);
}
.kpi-top { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.kpi-label-wrap { display: inline-flex; align-items: center; gap: 7px; min-width: 0; }
.kpi-icon {
  width: 26px; height: 26px; border-radius: 7px;
  display: inline-flex; align-items: center; justify-content: center;
  font-size: 14px; flex: 0 0 auto;
}
.tone-cyan { background: #ecfeff; color: #0891b2; }
.tone-blue { background: #eef4ff; color: #2563eb; }
.tone-indigo { background: #eef2ff; color: #4f46e5; }
.tone-amber { background: #fff4e5; color: #d97706; }
.tone-emerald { background: #ecfdf5; color: #059669; }
.tone-violet { background: #f5f3ff; color: #7c3aed; }
.kpi-label { color: #64748b; font-size: 12.5px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.delta {
  padding: 1px 6px; border-radius: 999px; font-size: 10.5px; font-weight: 700; font-variant-numeric: tabular-nums;
}
.delta.up { background: #ecfdf5; color: #059669; }
.delta.down { background: #fef2f2; color: #dc2626; }
.kpi-val {
  margin-top: 8px; color: #0f172a; font-size: 23px; font-weight: 700; line-height: 1.15;
  font-variant-numeric: tabular-nums;
}
.kpi-sub {
  margin-top: 5px; color: #64748b; font-size: 11.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  font-variant-numeric: tabular-nums;
}
.sections-stack { display: flex; flex-direction: column; gap: 14px; }
.grid-split { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 14px; align-items: stretch; }
.span-8 { grid-column: span 8; min-width: 0; }
.span-4 { grid-column: span 4; min-width: 0; }

@media (max-width: 1360px) {
  .kpi-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
@media (max-width: 960px) {
  .kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .span-8, .span-4 { grid-column: 1 / -1; }
}
</style>
