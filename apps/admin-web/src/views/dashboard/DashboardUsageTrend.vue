<template>
  <n-card class="panel-card usage-trend-card" :bordered="false">
    <template #header>
      <div class="trend-header">
        <div class="title-wrap">
          <span class="panel-title">{{ t('dash.trend.title') }}</span>
          <div class="metric-tabs" role="tablist">
            <button
              v-for="tab in tabs"
              :key="tab.key"
              type="button"
              class="metric-tab"
              :class="{ active: activeMetric === tab.key }"
              @click="activeMetric = tab.key"
            >
              {{ tab.label }}
            </button>
          </div>
        </div>
        <span class="granularity-badge">{{ granularityBadge }}</span>
      </div>
    </template>

    <div class="summary-strip">
      <div class="stat-chip">
        <span>{{ activeMetric === 'successRate' ? t('dash.trend.periodRate') : t('dash.trend.periodTotal') }}</span>
        <strong>{{ summaryPrimary }}</strong>
      </div>
      <div class="stat-chip">
        <span>{{ avgLabel }}</span>
        <strong>{{ summaryAvg }}</strong>
      </div>
      <div class="stat-chip">
        <span>{{ peakLabel }}</span>
        <strong>{{ summaryPeak }}</strong>
      </div>
      <div v-if="activePoint" class="hover-readout">
        <span class="hover-date">{{ activePoint.hoverLabel }}</span>
        <strong class="hover-val">{{ formatMetric(activePoint.val) }}</strong>
      </div>
    </div>

    <small v-if="asOfCaption" class="as-of-note">{{ asOfCaption }}</small>

    <div class="svg-stage" @mouseleave="hoverIdx = null">
      <svg class="trend-svg" :viewBox="`0 0 ${W} ${H}`" preserveAspectRatio="none">
        <defs>
          <linearGradient id="dashTrendAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" :stop-color="themeColor" stop-opacity="0.24" />
            <stop offset="100%" :stop-color="themeColor" stop-opacity="0.01" />
          </linearGradient>
        </defs>

        <line
          v-for="gy in gridLines"
          :key="gy"
          :x1="PAD_X"
          :x2="W - PAD_X"
          :y1="gy"
          :y2="gy"
          class="grid-line"
        />

        <path v-if="areaPath" :d="areaPath" fill="url(#dashTrendAreaGrad)" />
        <path
          v-if="linePath"
          :d="linePath"
          fill="none"
          :stroke="themeColor"
          stroke-width="2.4"
          stroke-linecap="round"
          stroke-linejoin="round"
        />

        <line
          v-if="activePoint"
          :x1="activePoint.x"
          :x2="activePoint.x"
          :y1="PAD_TOP"
          :y2="H - PAD_BOTTOM"
          :stroke="themeColor"
          stroke-dasharray="3 3"
          stroke-opacity="0.45"
        />

        <g v-for="(pt, idx) in chartPoints" :key="pt.key">
          <circle
            v-if="Number.isFinite(pt.val)"
            :cx="pt.x"
            :cy="pt.y"
            :r="hoverIdx === idx ? 4.8 : points.length <= 14 ? 3.2 : 2.3"
            :fill="hoverIdx === idx ? '#ffffff' : themeColor"
            :stroke="themeColor"
            :stroke-width="hoverIdx === idx ? 2.4 : 0"
          />
          <rect
            :x="pt.x - stepWidth / 2"
            :y="0"
            :width="stepWidth"
            :height="H"
            fill="transparent"
            class="hit-col"
            @mouseenter="hoverIdx = idx"
          />
        </g>
      </svg>

      <div class="x-axis">
        <span v-for="tick in axisTicks" :key="tick.key">{{ tick.label }}</span>
      </div>
    </div>
  </n-card>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { t, useLocale } from '@/composables/i18n';
import { formatAdminDateTime } from '@/composables/adminTimezone';
import { compactNumberUnits } from '@/locales/compactNumberUnits';
import { formatBucketHoverRange, pickAxisTicks } from '@/utils/timeSeriesLabels';
import type {
  AdaptiveTimeSeries,
  DailyTrendPoint,
  TimeSeriesGranularity,
  UsageWindowSummary,
} from '@/api/capability-analytics';

type TrendMetricKey = 'activeUsers' | 'sessions' | 'calls' | 'totalTokens' | 'successRate';

const props = defineProps<{
  timeSeries?: AdaptiveTimeSeries;
  trend: DailyTrendPoint[];
  summary?: UsageWindowSummary;
  end?: string;
}>();

const { locale } = useLocale();
const activeMetric = ref<TrendMetricKey>('calls');
const hoverIdx = ref<number | null>(null);

watch(
  () => props.timeSeries?.granularity,
  () => {
    hoverIdx.value = null;
  },
);

const W = 680;
const H = 186;
const PAD_X = 16;
const PAD_TOP = 16;
const PAD_BOTTOM = 16;

const granularity = computed<TimeSeriesGranularity>(() => props.timeSeries?.granularity || 'day');
const points = computed<DailyTrendPoint[]>(() => props.timeSeries?.points || props.trend.slice(-7));

const granularityBadge = computed(() => {
  if (granularity.value === 'hour') return t('dash.trend.badgeHour');
  if (granularity.value === 'month') return t('dash.trend.badgeMonth');
  return t('dash.trend.badgeDay');
});

const avgLabel = computed(() => {
  if (granularity.value === 'hour') return t('dash.trend.hourlyAvg');
  if (granularity.value === 'month') return t('dash.trend.monthlyAvg');
  return t('dash.trend.periodAvg');
});

const peakLabel = computed(() => {
  if (granularity.value === 'hour') return t('dash.trend.hourlyPeak');
  if (granularity.value === 'month') return t('dash.trend.monthlyPeak');
  return t('dash.trend.dailyPeak');
});

const asOfCaption = computed(() => {
  const iso = props.timeSeries?.windowEnd || props.end;
  if (!iso) return '';
  const localEnd = formatAdminDateTime(iso, '');
  if (!localEnd) return '';
  if (granularity.value === 'hour') return t('dash.trend.asOfHour', { end: localEnd });
  if (granularity.value === 'month') return t('dash.trend.asOfMonth', { end: localEnd });
  return t('dash.trend.asOfDay', { end: localEnd });
});

const tabs = computed(() => [
  { key: 'activeUsers' as const, label: t('dash.trend.tabUsers') },
  { key: 'sessions' as const, label: t('dash.trend.tabSessions') },
  { key: 'calls' as const, label: t('dash.trend.tabCalls') },
  { key: 'totalTokens' as const, label: t('dash.trend.tabTokens') },
  { key: 'successRate' as const, label: t('dash.trend.tabSuccess') },
]);

const themeColor = computed(() => {
  if (activeMetric.value === 'totalTokens') return '#4f46e5';
  if (activeMetric.value === 'successRate') return '#059669';
  if (activeMetric.value === 'activeUsers') return '#0891b2';
  if (activeMetric.value === 'sessions') return '#7c3aed';
  return '#2563eb';
});

const gridLines = [PAD_TOP, PAD_TOP + (H - PAD_TOP - PAD_BOTTOM) * 0.5, H - PAD_BOTTOM];

function readVal(pt: DailyTrendPoint): number {
  if (activeMetric.value === 'activeUsers') return Number(pt.activeUsers || 0);
  if (activeMetric.value === 'sessions') return Number(pt.sessions || 0);
  if (activeMetric.value === 'totalTokens') return Number(pt.totalTokens || 0);
  if (activeMetric.value === 'successRate') return pt.taskSuccessRate ?? Number.NaN;
  return Number(pt.tasks ?? 0);
}

const stepWidth = computed(() => {
  const count = Math.max(1, points.value.length - 1);
  return (W - PAD_X * 2) / count;
});

const chartPoints = computed(() => {
  const pts = points.value;
  if (!pts.length) return [];
  const vals = pts.map(readVal);
  const available = vals.filter(Number.isFinite);
  const maxV = activeMetric.value === 'successRate' ? 100 : Math.max(1, ...available);
  const minV = activeMetric.value === 'successRate' ? Math.min(80, ...(available.length ? available : [80])) : 0;
  const span = Math.max(1, maxV - minV);
  const usableH = H - PAD_TOP - PAD_BOTTOM;
  const count = Math.max(1, pts.length - 1);
  return pts.map((pt, idx) => {
    const val = vals[idx];
    const x = pts.length === 1 ? W / 2 : PAD_X + (idx / count) * (W - PAD_X * 2);
    const y = Number.isFinite(val) ? PAD_TOP + usableH - ((val - minV) / span) * usableH : H - PAD_BOTTOM;
    return {
      key: `${pt.bucketEnd || pt.date}-${idx}`,
      hoverLabel: formatBucketHoverRange(pt, granularity.value),
      val,
      x,
      y,
    };
  });
});

const linePath = computed(() => {
  const pts = chartPoints.value;
  if (!pts.length) return '';
  return pts
    .map((p, i) =>
      !Number.isFinite(p.val)
        ? ''
        : `${i === 0 || !Number.isFinite(pts[i - 1].val) ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`,
    )
    .join(' ');
});

const areaPath = computed(() => {
  const pts = chartPoints.value;
  if (pts.length < 2 || pts.some((p) => !Number.isFinite(p.val))) return '';
  const base = H - PAD_BOTTOM;
  return `${linePath.value} L${pts[pts.length - 1].x.toFixed(1)},${base} L${pts[0].x.toFixed(1)},${base} Z`;
});

const activePoint = computed(() => {
  const pts = chartPoints.value;
  if (!pts.length) return null;
  if (hoverIdx.value !== null && pts[hoverIdx.value]) return pts[hoverIdx.value];
  return pts[pts.length - 1];
});

const axisTicks = computed(() => pickAxisTicks(points.value, granularity.value));

function formatNum(value: number) {
  return new Intl.NumberFormat(locale.value, { maximumFractionDigits: 1 }).format(value);
}

function formatCompact(value: number) {
  const n = Number(value || 0);
  if (locale.value === 'en-US') {
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
    if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
    return formatNum(n);
  }
  if (n >= 100_000_000) return `${(n / 100_000_000).toFixed(1)}${compactNumberUnits.hundredMillion}`;
  if (n >= 10_000) return `${(n / 10_000).toFixed(1)}${compactNumberUnits.tenThousand}`;
  return formatNum(n);
}

function formatMetric(val: number): string {
  if (!Number.isFinite(val)) return '—';
  if (activeMetric.value === 'successRate') return `${val.toFixed(1)}%`;
  if (activeMetric.value === 'totalTokens') return formatCompact(val);
  return formatNum(val);
}

const valsList = computed(() => chartPoints.value.map((p) => p.val).filter(Number.isFinite));

const summaryPrimary = computed(() => {
  const s = props.summary;
  if (s) {
    if (activeMetric.value === 'successRate') return formatMetric(s.taskSuccessRate ?? NaN);
    if (activeMetric.value === 'activeUsers') return formatMetric(s.activeUsers);
    if (activeMetric.value === 'sessions') return formatMetric(s.sessions ?? 0);
    if (activeMetric.value === 'totalTokens') return formatMetric(s.totalTokens);
    return formatMetric(s.tasks ?? 0);
  }
  const list = valsList.value;
  if (!list.length) return '—';
  return formatMetric(list.reduce((a, b) => a + b, 0));
});

const summaryAvg = computed(() => {
  const list = valsList.value;
  if (!list.length) return '—';
  return formatMetric(list.reduce((a, b) => a + b, 0) / list.length);
});

const summaryPeak = computed(() => {
  const list = valsList.value;
  if (!list.length) return '—';
  return formatMetric(Math.max(...list));
});
</script>

<style scoped>
.panel-card {
  height: 100%;
  display: flex;
  flex-direction: column;
  border-radius: 12px;
  border: 1px solid #dfe7f3;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04);
}
.panel-card :deep(.n-card-header) { padding: 12px 16px 8px; }
.panel-card :deep(.n-card__content) {
  flex: 1;
  display: flex;
  flex-direction: column;
  padding: 0 16px 14px;
}
.trend-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.title-wrap {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
.panel-title { color: #0f172a; font-size: 14.5px; font-weight: 700; }
.metric-tabs {
  display: inline-flex;
  padding: 2px;
  border-radius: 8px;
  background: #f1f5f9;
  gap: 2px;
}
.metric-tab {
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #64748b;
  font-size: 12px;
  font-weight: 600;
  padding: 3px 9px;
  cursor: pointer;
  transition: all 0.15s ease;
}
.metric-tab.active {
  background: #ffffff;
  color: #2563eb;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.06);
}
.granularity-badge {
  padding: 3px 10px;
  border-radius: 999px;
  background: #eef4ff;
  color: #2563eb;
  font-size: 11.5px;
  font-weight: 700;
  white-space: nowrap;
}
.summary-strip {
  display: flex;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
  margin-bottom: 6px;
  padding: 6px 10px;
  border-radius: 8px;
  background: #f8fafd;
  border: 1px solid #edf2f8;
}
.stat-chip { display: inline-flex; align-items: baseline; gap: 6px; font-size: 12px; }
.stat-chip span { color: #64748b; }
.stat-chip strong { color: #0f172a; font-weight: 700; font-variant-numeric: tabular-nums; }
.hover-readout {
  margin-left: auto;
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  padding: 2px 8px;
  border-radius: 6px;
  background: #eef4ff;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.hover-date { color: #475569; }
.hover-val { color: #1d4ed8; font-weight: 700; }
.as-of-note { color: #64748b; font-size: 11px; margin-bottom: 4px; }
.svg-stage {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 6px;
}
.trend-svg { width: 100%; flex: 1; min-height: 186px; display: block; }
.grid-line { stroke: #e2e8f0; stroke-width: 1; stroke-dasharray: 3 3; }
.hit-col { cursor: crosshair; }
.x-axis {
  display: flex;
  justify-content: space-between;
  padding: 0 6px;
  color: #94a3b8;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
</style>
