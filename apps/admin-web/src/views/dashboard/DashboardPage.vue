<template>
  <div class="dashboard-page">
    <n-spin :show="loading">
      <header class="workbench-topbar" :class="`health-${healthStatus}`">
        <div class="org-identity">
          <span v-if="overview" class="health-dot" aria-hidden="true" />
          <strong class="org-name" :title="overview?.billing.orgName || t('legacy.org_space')">
            {{ overview?.billing.orgName || t('legacy.org_space') }}
          </strong>
          <component :is="ProductDashboardEditionBadge" v-if="ProductDashboardEditionBadge" />
          <n-tag v-else size="small" round :bordered="false" :type="editionTagType">
            {{ productEditionLabel }}
          </n-tag>
          <span class="topbar-divider" />
          <span v-if="overview" class="health-text">{{ healthLabel }}</span>
          <span v-if="overview" class="member-meta">
            <strong>{{ overview?.billing.currentMembersCount ?? 0 }}</strong>&nbsp;{{ memberCapacityLabel }}
          </span>
          <button type="button" class="status-link-btn" @click="go('/system/status')">
            {{ t('deployment.open') }} →
          </button>
          <template v-if="ProductDashboardBillingActions && overview">
            <span class="topbar-divider" />
            <component
              :is="ProductDashboardBillingActions"
              :billing="overview.billing"
            />
          </template>
        </div>

        <div class="topbar-controls">
          <div class="period-switch" role="tablist">
            <button
              v-for="d in ([1, 7, 30, 365] as const)"
              :key="d"
              type="button"
              class="period-btn"
              :class="{ active: periodDays === d }"
              @click="setPeriod(d)"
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
          <n-button quaternary size="small" :loading="loading" @click="loadOverview">
            {{ t('legacy.refresh') }}
          </n-button>
        </div>
      </header>

      <template v-if="overview">
      <section class="metrics-grid">
        <button
          v-for="metric in primaryMetricCards"
          :key="metric.key"
          :title="metric.key === 'tokens' ? t('dash.cacheScope', { coverage: win.cacheCoverage == null ? '—' : win.cacheCoverage + '%' }) : ['users', 'sessions'].includes(metric.key) ? t('dash.reportScope') : metric.note"
          type="button"
          class="metric-card"
          :class="[`accent-${metric.accent}`, { 'card-alert': metric.highlightAlert }]"
          @click="handleCardClick(metric)"
        >
          <div class="metric-head">
            <span class="metric-icon" v-html="metric.icon" aria-hidden="true" />
            <span class="metric-label">{{ metric.label }}</span>
            <span v-if="metric.deltaText" class="delta-pill" :class="metric.deltaPositive ? 'up' : 'down'">
              {{ metric.deltaText }}
            </span>
          </div>
          <div class="metric-value" :title="metric.value">{{ metric.value }}</div>
          <div class="metric-note" :title="metric.note">{{ metric.note }}</div>
        </button>

        <component :is="ProductDashboardSixthKpi" v-if="ProductDashboardSixthKpi" />
        <button
          v-else
          type="button"
          class="metric-card accent-violet"
          @click="go('/settings/sandbox')"
        >
          <div class="metric-head">
            <span class="metric-icon" v-html="icons.sandbox" aria-hidden="true" />
            <span class="metric-label">{{ t('dash.kpi.sandboxQueue') }}</span>
          </div>
          <div class="metric-value">{{ communitySixthValue }}</div>
          <div class="metric-note">{{ communitySixthNote }}</div>
        </button>
      </section>

      <section class="workbench-row">
        <DashboardUsageTrend
          class="span-8"
          :time-series="insights.timeSeries"
          :trend="insights.trend"
          :summary="win"
          :end="win.windowEnd"
        />
        <DashboardAlertsCenter
          id="dashboard-alerts-anchor"
          class="span-4"
          :alerts="insights.alerts"
          :counts="insights.alertCounts"
          @navigate="go"
        />
      </section>

      <section class="workbench-row last-row">
        <div class="span-8 left-stack">
          <DashboardQuickLinks @navigate="go" />
          <DashboardResourcesGrid :resources="insights.resources" @navigate="go" />
        </div>
        <DashboardActivityRankPanel
          class="span-4"
          :operations="insights.recentOperations"
          :rankings="insights.rankings"
          @navigate="go"
        />
      </section>

      </template>
      <n-alert
        v-if="errorText"
        type="warning"
        :bordered="false"
        closable
        class="dashboard-alert"
        @close="errorText = ''"
      >
        {{ errorText }}
      </n-alert>
    </n-spin>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { apiClient } from '@/api/client';
import { t, translateSourceText, useLocale } from '@/composables/i18n';
import { compactNumberUnits } from '@/locales/compactNumberUnits';
import adminProductUiExtension from '@movo-admin-product-extension';
import DashboardUsageTrend from './DashboardUsageTrend.vue';
import DashboardAlertsCenter from './DashboardAlertsCenter.vue';
import DashboardQuickLinks from './DashboardQuickLinks.vue';
import DashboardResourcesGrid from './DashboardResourcesGrid.vue';
import DashboardActivityRankPanel from './DashboardActivityRankPanel.vue';
import type { UsageWindowSummary } from '@/api/capability-analytics';
import type {
  DashboardOverviewResponse,
  DashboardWorkbenchInsights,
  HealthStatus,
} from './dashboardTypes';

interface MetricCardView {
  key: string;
  label: string;
  value: string;
  deltaText: string | null;
  deltaPositive: boolean;
  note: string;
  icon: string;
  accent: string;
  route: string;
  scrollToAlerts?: boolean;
  highlightAlert?: boolean;
}

const router = useRouter();
const { locale } = useLocale();
const ProductDashboardBillingActions = adminProductUiExtension.dashboardBillingActions;
const ProductDashboardEditionBadge = adminProductUiExtension.dashboardEditionBadge;
const ProductDashboardSixthKpi = adminProductUiExtension.dashboardSixthKpi;

const overview = ref<DashboardOverviewResponse | null>(null);
const periodDays = ref<1 | 7 | 30 | 365>(7);
const loading = ref(false);
const errorText = ref('');

const defaultWin: UsageWindowSummary = {
  calls: 0,
  callsDeltaPct: null,
  sessions: 0,
  sessionsDeltaPct: null,
  failedCalls: 0,
  totalTokens: 0,
  tokensDeltaPct: null,
  promptTokens: 0,
  completionTokens: 0,
  cachedTokens: 0,
  cacheHitRate: 0,
  activeUsers: 0,
  usersDeltaPct: null,
  activeDepartments: 0,
  successRate: null,
  successRateDeltaPp: null,
  avgDurationMs: 0,
  costsByCurrency: { CNY: 0, USD: 0 },
  pricedCallsByCurrency: { CNY: 0, USD: 0 },
  unpricedCalls: 0,
  lastCalledAt: null,
};

const insights = computed<DashboardWorkbenchInsights>(() => overview.value?.insights || {
  periodDays: periodDays.value,
  windowSummary: defaultWin,
  trend: [],
  alerts: [],
  alertCounts: { total: 0, critical: 0, warning: 0, notice: 0 },
  resources: [],
  recentOperations: [],
  rankings: { skills: [], tools: [], models: [], failures: [] },
  runtimeSlot: {
    sandboxEnabled: false,
    sandboxHealthy: false,
    sandboxRunning: 0,
    sandboxCapacity: 0,
    activeBackgroundJobs: 0,
  },
});

const win = computed(() => insights.value.windowSummary);
const healthStatus = computed<HealthStatus>(() => overview.value?.health.status || 'healthy');
const isCommunity = computed(() => overview.value?.billing.edition === 'community');

const productEditionLabel = computed(() => {
  const extensionLabel = adminProductUiExtension.productEditionLabel;
  if (extensionLabel) return translateSourceText(extensionLabel);
  if (isCommunity.value) return t('legacy.community_edition');
  const tier = overview.value?.billing.tier;
  if (tier === 'plus') return t('legacy.plus_personal');
  if (tier === 'pro') return t('legacy.pro_team');
  if (tier === 'enterprise') return t('legacy.enterprise');
  return t('legacy.free_edition');
});
const editionTagType = computed(
  () => adminProductUiExtension.productEditionTagType || (isCommunity.value ? 'success' : 'info'),
);
const memberCapacityLabel = computed(() => {
  const limit = overview.value?.billing.userLimit;
  return limit === null || limit === undefined
    ? t('dashboard.memberCount')
    : t('additional.members', { count: limit });
});
const healthLabel = computed(() => {
  if (healthStatus.value === 'critical') return t('legacy.need_action');
  if (healthStatus.value === 'warning') return t('legacy.to_be_confirmed');
  return t('legacy.healthy');
});

const icons = {
  users: '<svg viewBox="0 0 24 24" fill="none"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
  sessions: '<svg viewBox="0 0 24 24" fill="none"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
  success: '<svg viewBox="0 0 24 24" fill="none"><path d="M20 6 9 17l-5-5"/><path d="M21 12a9 9 0 1 1-3-6.7"/></svg>',
  tokens: '<svg viewBox="0 0 24 24" fill="none"><path d="M12 3 4 7l8 4 8-4-8-4Z"/><path d="m4 12 8 4 8-4"/><path d="m4 17 8 4 8-4"/></svg>',
  alerts: '<svg viewBox="0 0 24 24" fill="none"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>',
  sandbox: '<svg viewBox="0 0 24 24" fill="none"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/></svg>',
};

function fmtPctDelta(val: number | null | undefined): { text: string | null; up: boolean } {
  if (val === null || val === undefined) return { text: null, up: true };
  return { text: `${val >= 0 ? '+' : ''}${val}%`, up: val >= 0 };
}

function fmtPpDelta(val: number | null | undefined): { text: string | null; up: boolean } {
  if (val === null || val === undefined) return { text: null, up: true };
  return { text: `${val >= 0 ? '+' : ''}${val}pp`, up: val >= 0 };
}

const primaryMetricCards = computed<MetricCardView[]>(() => {
  const uDelta = fmtPctDelta(win.value.usersDeltaPct);
  const sessVal = win.value.sessions;
  const sDelta = fmtPctDelta(win.value.sessionsDeltaPct);
  const srDelta = fmtPpDelta(win.value.taskSuccessRateDeltaPp);
  const tDelta = fmtPctDelta(win.value.tokensDeltaPct);
  const ac = insights.value.alertCounts;
  const alertNote = ac.critical > 0 || ac.warning > 0
    ? t('dash.kpi.alertsBreakdown', { critical: ac.critical, warning: ac.warning })
    : ac.notice > 0
      ? t('dash.kpi.alertsNoticeOnly', { notice: ac.notice })
      : t('dash.kpi.alertsAllClear');

  return [
    {
      key: 'users',
      label: t('dash.kpi.activeUsers'),
      value: formatNumber(win.value.activeUsers),
      deltaText: uDelta.text,
      deltaPositive: uDelta.up,
      note: t('dash.kpi.activeUsersSub', {
        total: overview.value?.assets.users.total ?? 0,
        depts: win.value.activeDepartments,
      }),
      icon: icons.users,
      accent: 'cyan',
      route: '/organizations/users',
    },
    {
      key: 'sessions',
      label: t('dash.kpi.activeSessions'),
      value: sessVal == null ? '—' : formatNumber(sessVal),
      deltaText: sDelta.text,
      deltaPositive: sDelta.up,
      note: t('dash.kpi.taskVolume', { tasks: win.value.tasks ?? '—', calls: formatNumber(win.value.calls) }),
      icon: icons.sessions,
      accent: 'blue',
      route: '/token-stats',
    },
    {
      key: 'success',
      label: t('dash.kpi.successRate'),
      value: win.value.taskSuccessRate == null ? '—' : `${win.value.taskSuccessRate}%`,
      deltaText: srDelta.text,
      deltaPositive: srDelta.up,
      note: t('dash.kpi.taskResult', { failed: win.value.failedTasks ?? '—', cancelled: win.value.cancelledTasks ?? '—' }),
      icon: icons.success,
      accent: win.value.taskSuccessRate != null && win.value.taskSuccessRate < 95 ? 'amber' : 'emerald',
      route: '/token-stats',
    },
    {
      key: 'tokens',
      label: t('legacy.tokens_consumed'),
      value: formatCompact(win.value.totalTokens),
      deltaText: tDelta.text,
      deltaPositive: tDelta.up,
      note: `${t((win.value.cacheCoverage ?? 0) < 50 && win.value.cacheHitRate != null ? 'stats.sampleRate' : 'capStats.cacheHitRate')} ${win.value.cacheHitRate == null ? '—' : win.value.cacheHitRate + '%'}`,
      icon: icons.tokens,
      accent: 'indigo',
      route: '/capability-stats',
    },
    {
      key: 'alerts',
      label: t('dash.kpi.alerts'),
      value: formatNumber(ac.total),
      deltaText: null,
      deltaPositive: true,
      note: alertNote,
      icon: icons.alerts,
      accent: ac.critical > 0 ? 'rose' : ac.warning > 0 ? 'amber' : 'emerald',
      route: '/system/status',
      scrollToAlerts: true,
      highlightAlert: ac.critical > 0,
    },
  ];
});

const communitySixthValue = computed(() => {
  const slot = insights.value.runtimeSlot;
  if (slot.sandboxEnabled && !slot.sandboxHealthy) return '—';
  if (slot.sandboxEnabled) {
    return `${slot.sandboxRunning} / ${slot.sandboxCapacity || 0}`;
  }
  return formatNumber(slot.activeBackgroundJobs);
});

const communitySixthNote = computed(() => {
  const slot = insights.value.runtimeSlot;
  if (slot.sandboxEnabled && !slot.sandboxHealthy) return t('dash.kpi.unreachable', { jobs: slot.activeBackgroundJobs });
  return slot.sandboxEnabled
    ? t('dash.kpi.knowledgeOnline', { jobs: slot.activeBackgroundJobs })
    : t('dash.kpi.knowledgeOff', { jobs: slot.activeBackgroundJobs });
});

function handleCardClick(card: MetricCardView) {
  if (card.scrollToAlerts) {
    const el = document.getElementById('dashboard-alerts-anchor');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      return;
    }
  }
  go(card.route);
}

function setPeriod(next: 1 | 7 | 30 | 365) {
  if (periodDays.value === next) return;
  periodDays.value = next;
  void loadOverview();
}

let requestId = 0;
async function loadOverview() {
  const id = ++requestId;
  if (overview.value?.insights?.periodDays !== periodDays.value) overview.value = null;
  loading.value = true;
  errorText.value = '';
  try {
    const { data } = await apiClient.get<DashboardOverviewResponse>('/api/dashboard/overview', {
      params: { days: periodDays.value },
      timeout: 15000,
    });
    if (id === requestId) overview.value = data;
  } catch {
    if (id !== requestId) return;
    overview.value = null;
    errorText.value = t('dash.reportUnavailable');
  } finally {
    if (id === requestId) loading.value = false;
  }
}

function go(route: string) {
  router.push(route);
}

function formatNumber(value: number) {
  return new Intl.NumberFormat(locale.value).format(Number(value || 0));
}

function formatCompact(value: number) {
  const amount = Number(value || 0);
  if (locale.value === 'en-US') {
    if (amount >= 1_000_000_000) return `${(amount / 1_000_000_000).toFixed(1)}B`;
    if (amount >= 1_000_000) return `${(amount / 1_000_000).toFixed(1)}M`;
    if (amount >= 1_000) return `${(amount / 1_000).toFixed(1)}K`;
    return formatNumber(amount);
  }
  if (amount >= 100_000_000) return `${(amount / 100_000_000).toFixed(1)} ${compactNumberUnits.hundredMillion}`;
  if (amount >= 10_000) return `${(amount / 10_000).toFixed(1)} ${compactNumberUnits.tenThousand}`;
  return formatNumber(amount);
}

onMounted(loadOverview);
</script>

<style scoped>
.dashboard-page {
  height: calc(100vh - 64px);
  overflow-y: auto;
  padding: 12px 20px 20px;
  background: #f4f7fb;
}
.workbench-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 9px 14px;
  margin-bottom: 12px;
  border-radius: 11px;
  border: 1px solid #dfe7f3;
  background: #ffffff;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.03);
}
.org-identity {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  min-width: 0;
  line-height: 20px;
}
.org-identity :deep(.runtime-versions) {
  margin-top: 0;
  line-height: 20px;
}
.org-name {
  display: inline-flex;
  align-items: center;
  color: #0f172a;
  font-size: 14px;
  font-weight: 700;
  line-height: 20px;
  max-width: 240px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.topbar-divider {
  width: 1px;
  height: 13px;
  background: #dbe3ef;
  flex: 0 0 auto;
}
.health-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: #10b981;
  box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.16);
  flex: 0 0 auto;
}
.health-warning .health-dot { background: #f59e0b; box-shadow: 0 0 0 3px rgba(245, 158, 11, 0.16); }
.health-critical .health-dot { background: #ef4444; box-shadow: 0 0 0 3px rgba(239, 68, 68, 0.16); }
.health-text {
  display: inline-flex;
  align-items: center;
  font-size: 12px;
  line-height: 20px;
  font-weight: 600;
  color: #059669;
}
.health-warning .health-text { color: #d97706; }
.health-critical .health-text { color: #dc2626; }
.member-meta {
  display: inline-flex;
  align-items: center;
  color: #64748b;
  font-size: 12px;
  line-height: 20px;
  font-variant-numeric: tabular-nums;
}
.member-meta strong { color: #1e293b; font-weight: 600; }
.status-link-btn {
  display: inline-flex;
  align-items: center;
  padding: 0;
  margin: 0;
  border: 0;
  background: transparent;
  color: #2563eb;
  font-size: 12px;
  font-weight: 600;
  line-height: 20px;
  cursor: pointer;
  white-space: nowrap;
}
.status-link-btn:hover {
  color: #1d4ed8;
  text-decoration: underline;
}
.topbar-controls {
  display: flex;
  align-items: center;
  gap: 8px;
}
.period-switch {
  display: inline-flex;
  padding: 3px;
  border-radius: 8px;
  background: #eef2f8;
  gap: 3px;
}
.period-btn {
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #475569;
  font-size: 12px;
  font-weight: 600;
  padding: 4px 11px;
  cursor: pointer;
}
.period-btn.active {
  background: #ffffff;
  color: #2563eb;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
}
.metrics-grid {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 12px;
  margin-bottom: 12px;
}
.metric-card {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  min-height: 104px;
  padding: 12px 14px;
  border: 1px solid #dfe7f3;
  border-radius: 12px;
  background: #ffffff;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.03);
  cursor: pointer;
  text-align: left;
  transition: border-color 0.18s ease, box-shadow 0.18s ease;
}
.metric-card:hover {
  border-color: #bfd2f8;
  box-shadow: 0 6px 16px rgba(24, 52, 108, 0.06);
}
.metric-card.card-alert {
  border-color: #fecdd3;
  background: linear-gradient(180deg, #ffffff 0%, #fff8f9 100%);
}
.metric-head {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}
.metric-icon {
  width: 26px;
  height: 26px;
  border-radius: 7px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
}
.metric-icon :deep(svg) {
  width: 14px;
  height: 14px;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.accent-blue .metric-icon { background: #eef4ff; color: #2563eb; }
.accent-indigo .metric-icon { background: #eef2ff; color: #4f46e5; }
.accent-cyan .metric-icon { background: #ecfeff; color: #0891b2; }
.accent-emerald .metric-icon { background: #ecfdf5; color: #059669; }
.accent-amber .metric-icon { background: #fff4e5; color: #d97706; }
.accent-rose .metric-icon { background: #fef2f2; color: #dc2626; }
.accent-violet .metric-icon { background: #f5f3ff; color: #7c3aed; }
.metric-label {
  color: #64748b;
  font-size: 12.5px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.delta-pill {
  margin-left: auto;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.delta-pill.up { background: #ecfdf5; color: #059669; }
.delta-pill.down { background: #fef2f2; color: #dc2626; }
.metric-value {
  margin-top: 7px;
  color: #0f172a;
  font-size: 22px;
  font-weight: 700;
  line-height: 1.15;
  letter-spacing: -0.02em;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.metric-note {
  margin-top: 4px;
  color: #64748b;
  font-size: 11.5px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-variant-numeric: tabular-nums;
}
.workbench-row {
  display: grid;
  grid-template-columns: repeat(12, minmax(0, 1fr));
  gap: 12px;
  margin-bottom: 12px;
}
.last-row { margin-bottom: 0; }
.span-8 { grid-column: span 8; min-width: 0; }
.span-4 { grid-column: span 4; min-width: 0; }
.left-stack {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.dashboard-alert { margin-top: 12px; }

@media (max-width: 1360px) {
  .metrics-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
@media (max-width: 960px) {
  .dashboard-page { height: auto; min-height: calc(100vh - 64px); padding: 12px; }
  .metrics-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .span-8, .span-4 { grid-column: 1 / -1; }
}
</style>
