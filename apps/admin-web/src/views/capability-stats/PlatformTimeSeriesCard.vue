<template>
  <n-card class="panel-card ts-card" :bordered="false">
    <template #header>
      <div class="ts-header">
        <div class="ts-left">
          <span class="panel-title">
            <span class="sec-icon tone-blue" aria-hidden="true"><n-icon :component="TrendingUpOutline" /></span>
            <span>{{ t('capStats.ts.title') }}</span>
          </span>
          <div class="mode-tabs" role="tablist">
            <button
              v-for="tab in tabs"
              :key="tab.key"
              type="button"
              class="mode-tab"
              :class="{ active: mode === tab.key }"
              @click="mode = tab.key"
            >
              {{ tab.label }}
            </button>
          </div>
        </div>
        <span class="granularity-tag">{{ granularityText }}</span>
      </div>
    </template>

    <div class="ts-summary">
      <div class="ts-chip">
        <span>{{ t('dash.trend.periodTotal') }}</span>
        <strong>{{ periodTotalText }}</strong>
      </div>
      <div class="ts-chip">
        <span>{{ t('capStats.ts.bucketAvg') }}</span>
        <strong>{{ bucketAvgText }}</strong>
      </div>
      <div class="ts-chip">
        <span>{{ t('capStats.ts.bucketPeak') }}</span>
        <strong>{{ bucketPeakText }}</strong>
      </div>
      <div v-if="mode === 'tokens'" class="token-legend">
        <span><i class="dot dot-prompt" />{{ t('tokenStats.promptShort') }}</span>
        <span><i class="dot dot-comp" />{{ t('tokenStats.completionShort') }}</span>
      </div>
      <div v-if="activeBar" class="hover-pill">
        <span class="hover-range">{{ activeBar.rangeLabel }}</span>
        <strong>{{ activeBar.detailText }}</strong>
      </div>
    </div>

    <div class="bars-stage" @mouseleave="hoverIdx = null">
      <div class="bars-grid">
        <div
          v-for="(bar, idx) in bars"
          :key="bar.key"
          class="bar-slot"
          :class="{ hovered: hoverIdx === idx }"
          @mouseenter="hoverIdx = idx"
        >
          <div class="bar-track">
            <template v-if="mode === 'tokens'">
              <div class="bar-stack" :style="{ height: `${bar.pct}%` }">
                <div class="seg-comp" :style="{ height: `${bar.compShare}%` }" />
                <div class="seg-prompt" :style="{ height: `${100 - bar.compShare}%` }" />
              </div>
            </template>
            <template v-else>
              <div class="bar-single" :class="`tone-${mode}`" :style="{ height: `${bar.pct}%` }" />
            </template>
          </div>
        </div>
      </div>

      <div class="x-axis">
        <span v-for="tick in axisTicks" :key="tick.key">{{ tick.label }}</span>
      </div>
    </div>
  </n-card>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { TrendingUpOutline } from '@vicons/ionicons5';
import { t, useLocale } from '@/composables/i18n';
import { compactNumberUnits } from '@/locales/compactNumberUnits';
import { formatBucketHoverRange, pickAxisTicks } from '@/utils/timeSeriesLabels';
import type { AdaptiveTimeSeries, UsageWindowSummary } from '@/api/capability-analytics';

type SeriesMode = 'tokens' | 'calls' | 'users' | 'caps';

const props = defineProps<{
  timeSeries: AdaptiveTimeSeries;
  summary: UsageWindowSummary;
  totalCapabilities: number;
}>();

const { locale } = useLocale();
const mode = ref<SeriesMode>('tokens');
const hoverIdx = ref<number | null>(null);

watch(
  () => props.timeSeries.granularity,
  () => {
    hoverIdx.value = null;
  },
);

const tabs = computed(() => [
  { key: 'tokens' as const, label: t('capStats.ts.tabTokens') },
  { key: 'calls' as const, label: t('capStats.ts.tabCalls') },
  { key: 'users' as const, label: t('capStats.ts.tabUsers') },
  { key: 'caps' as const, label: t('capStats.ts.tabCaps') },
]);

const granularityText = computed(() => {
  const g = props.timeSeries.granularity;
  const count = props.timeSeries.points.length;
  if (g === 'hour') return t('capStats.ts.granularityHour');
  if (g === 'month') return t('capStats.ts.granularityMonth', { count });
  return t('capStats.ts.granularityDay', { count });
});

function formatNum(value: number) {
  return new Intl.NumberFormat('zh-CN').format(Math.round(value || 0));
}

function formatCompact(value: number) {
  const n = Number(value || 0);
  if (n === 0) return '0';
  if (locale.value === 'en-US') {
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
    if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
    return formatNum(n);
  }
  if (n >= 100_000_000) return `${(n / 100_000_000).toFixed(1)}${compactNumberUnits.hundredMillion}`;
  if (n >= 10_000) return `${(n / 10_000).toFixed(1)}${compactNumberUnits.tenThousand}`;
  return formatNum(n);
}

function primaryVal(pt: AdaptiveTimeSeries['points'][number]): number {
  if (mode.value === 'tokens') return Number(pt.totalTokens || 0);
  if (mode.value === 'calls') return Number(pt.calls || 0);
  if (mode.value === 'users') return Number(pt.activeUsers || 0);
  return Number(pt.capabilityCalls || 0);
}

const bars = computed(() => {
  const pts = props.timeSeries.points;
  const vals = pts.map(primaryVal);
  const maxV = Math.max(1, ...vals);
  return pts.map((pt, idx) => {
    const val = vals[idx];
    const pTok = Number(pt.promptTokens || 0);
    const cTok = Number(pt.completionTokens || 0);
    const sumIo = Math.max(1, pTok + cTok);
    let detailText = '';
    if (mode.value === 'tokens') {
      detailText = t('capStats.ts.hoverTokens', {
        total: formatCompact(pt.totalTokens),
        prompt: formatCompact(pTok),
        completion: formatCompact(cTok),
      });
    } else if (mode.value === 'calls') {
      detailText = t('capStats.ts.hoverCalls', {
        calls: formatNum(pt.calls),
        tasks: formatNum(pt.tasks ?? 0),
      });
    } else if (mode.value === 'users') {
      detailText = t('capStats.ts.hoverUsers', {
        users: formatNum(pt.activeUsers),
        sessions: formatNum(pt.sessions ?? 0),
      });
    } else {
      detailText = t('capStats.ts.hoverCaps', { count: formatNum(pt.capabilityCalls ?? 0) });
    }
    return {
      key: `${pt.bucketEnd || pt.date}-${idx}`,
      val,
      pct: val > 0 ? Math.max(5, Math.round((val / maxV) * 100)) : 0,
      compShare: Math.round((cTok / sumIo) * 100),
      rangeLabel: formatBucketHoverRange(pt, props.timeSeries.granularity),
      detailText,
    };
  });
});

const activeBar = computed(() => {
  if (!bars.value.length) return null;
  if (hoverIdx.value !== null && bars.value[hoverIdx.value]) return bars.value[hoverIdx.value];
  return bars.value[bars.value.length - 1];
});

const axisTicks = computed(() => pickAxisTicks(props.timeSeries.points, props.timeSeries.granularity));

function fmtModeVal(v: number): string {
  return mode.value === 'tokens' ? formatCompact(v) : formatNum(v);
}

const periodTotalText = computed(() => {
  if (mode.value === 'tokens') return formatCompact(props.summary.totalTokens);
  if (mode.value === 'calls') return formatNum(props.summary.calls);
  if (mode.value === 'users') return formatNum(props.summary.activeUsers);
  return formatNum(props.totalCapabilities);
});

const bucketAvgText = computed(() => {
  const list = bars.value.map((b) => b.val);
  if (!list.length) return '0';
  return fmtModeVal(list.reduce((a, b) => a + b, 0) / list.length);
});

const bucketPeakText = computed(() => {
  const list = bars.value.map((b) => b.val);
  if (!list.length) return '0';
  return fmtModeVal(Math.max(...list));
});
</script>

<style scoped>
.panel-card {
  border-radius: 12px;
  border: 1px solid #dfe7f3;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04);
}
.panel-card :deep(.n-card-header) { padding: 12px 18px 8px; }
.panel-card :deep(.n-card__content) { padding: 0 18px 14px; display: flex; flex-direction: column; gap: 10px; }
.ts-header { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.ts-left { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.panel-title { color: #0f172a; font-size: 15px; font-weight: 700; display: inline-flex; align-items: center; gap: 7px; }
.sec-icon { width: 22px; height: 22px; border-radius: 6px; display: inline-flex; align-items: center; justify-content: center; font-size: 13px; background: #eef4ff; color: #2563eb; }
.mode-tabs { display: inline-flex; padding: 2px; border-radius: 8px; background: #f1f5f9; gap: 2px; }
.mode-tab {
  border: 0; border-radius: 6px; background: transparent; color: #64748b;
  font-size: 12px; font-weight: 600; padding: 3px 10px; cursor: pointer;
}
.mode-tab.active { background: #ffffff; color: #2563eb; box-shadow: 0 1px 2px rgba(15, 23, 42, 0.06); }
.granularity-tag {
  padding: 3px 10px; border-radius: 999px; background: #eef4ff; color: #2563eb;
  font-size: 11.5px; font-weight: 700; white-space: nowrap;
}
.ts-summary {
  display: flex; align-items: center; gap: 16px; flex-wrap: wrap;
  padding: 6px 12px; border-radius: 8px; background: #f8fafd; border: 1px solid #edf2f8;
}
.ts-chip { display: inline-flex; align-items: baseline; gap: 6px; font-size: 12px; }
.ts-chip span { color: #64748b; }
.ts-chip strong { color: #0f172a; font-weight: 700; font-variant-numeric: tabular-nums; }
.token-legend { display: inline-flex; align-items: center; gap: 12px; font-size: 11.5px; color: #475569; }
.token-legend span { display: inline-flex; align-items: center; gap: 5px; }
.dot { width: 8px; height: 8px; border-radius: 999px; display: inline-block; }
.dot-prompt, .seg-prompt { background: #3b82f6; }
.dot-comp, .seg-comp { background: #6366f1; }
.hover-pill {
  margin-left: auto; display: inline-flex; align-items: baseline; gap: 8px;
  padding: 2px 9px; border-radius: 6px; background: #eef4ff; font-size: 12px; font-variant-numeric: tabular-nums;
}
.hover-range { color: #475569; }
.hover-pill strong { color: #1d4ed8; font-weight: 700; }
.bars-stage {
  padding: 12px 12px 6px; border-radius: 10px; background: #fafcff; border: 1px solid #edf2f8;
  display: flex; flex-direction: column; gap: 6px;
}
.bars-grid {
  display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr);
  gap: 5px; height: 158px; align-items: stretch;
}
.bar-slot {
  display: flex; align-items: flex-end; justify-content: center;
  padding: 0 1px; border-radius: 6px; cursor: pointer; transition: background 0.14s ease;
}
.bar-slot.hovered { background: rgba(37, 99, 235, 0.06); }
.bar-track {
  width: 100%; max-width: 30px; height: 100%; border-radius: 5px;
  background: #eef2f8; display: flex; align-items: flex-end; overflow: hidden;
}
.bar-stack { width: 100%; display: flex; flex-direction: column; border-radius: 5px 5px 0 0; overflow: hidden; transition: height 0.2s ease; }
.bar-single { width: 100%; border-radius: 5px 5px 0 0; transition: height 0.2s ease; }
.tone-calls { background: linear-gradient(180deg, #3b82f6 0%, #2563eb 100%); }
.tone-users { background: linear-gradient(180deg, #06b6d4 0%, #0891b2 100%); }
.tone-caps { background: linear-gradient(180deg, #8b5cf6 0%, #7c3aed 100%); }
.x-axis {
  display: flex; justify-content: space-between; padding: 0 4px;
  color: #94a3b8; font-size: 11px; font-variant-numeric: tabular-nums;
}
</style>
