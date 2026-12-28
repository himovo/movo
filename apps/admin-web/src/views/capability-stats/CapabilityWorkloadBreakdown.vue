<template>
  <n-card class="panel-card workload-card" :bordered="false">
    <template #header>
      <div class="panel-header">
        <span class="panel-title">
          <span class="sec-icon" aria-hidden="true"><n-icon :component="PieChartOutline" /></span>
          <span>{{ t('capStats.workloadTitle') }}</span>
        </span>
      </div>
    </template>

    <div class="workload-grid">
      <section class="workload-col">
        <div class="col-title">{{ t('capStats.usageStructure') }}</div>
        <div class="stage-list">
          <div v-for="item in stageItems" :key="item.key" class="stage-row">
            <div class="stage-head">
              <span class="stage-name">
                <i class="dot" :class="`dot-${item.key}`" />
                {{ stageLabel(item.key) }}
              </span>
              <span class="stage-stats">
                <small>{{ formatNum(item.calls) }} {{ t('capStats.colCalls') }}</small>
                <strong>{{ item.tokenShare.toFixed(1) }}%</strong>
                <span>{{ formatCompact(item.totalTokens) }}</span>
              </span>
            </div>
            <div class="stage-track">
              <div
                class="stage-fill"
                :class="`dot-${item.key}`"
                :style="{ width: `${Math.max(item.totalTokens > 0 ? 3 : 0, item.tokenShare)}%` }"
              />
            </div>
          </div>
        </div>
      </section>

      <section class="workload-col right-col">
        <div class="io-box">
          <div class="col-title">{{ t('capStats.ioCacheTitle') }}</div>
          <div class="stacked-bar">
            <div class="seg seg-cached" :style="{ width: `${ioShares.cached}%` }" />
            <div class="seg seg-prompt" :style="{ width: `${ioShares.uncached}%` }" />
            <div class="seg seg-unknown" :style="{ width: `${ioShares.unknown}%` }" />
            <div class="seg seg-completion" :style="{ width: `${ioShares.completion}%` }" />
          </div>
          <div class="io-legend">
            <span><i class="dot seg-cached" />{{ t('capStats.cachedHitSegment') }} <strong>{{ formatCompact(summary.cachedTokens) }}</strong></span>
            <span><i class="dot seg-prompt" />{{ t('capStats.uncachedPromptSegment') }} <strong>{{ formatCompact(uncachedPrompt) }}</strong></span>
            <span v-if="unknownPrompt"><i class="dot seg-unknown" />{{ t('capStats.unknownCache') }} <strong>{{ formatCompact(unknownPrompt) }}</strong></span>
            <span><i class="dot seg-completion" />{{ t('capStats.completionSegment') }} <strong>{{ formatCompact(summary.completionTokens) }}</strong></span>
          </div>
        </div>

        <div class="modality-box">
          <div class="col-title">{{ t('capStats.modalityDistTitle') }}</div>
          <div class="modality-chips">
            <div v-for="mod in modalityItems" :key="mod.modality" class="modality-chip">
              <span class="mod-name">{{ modalityLabel(mod.modality) }}</span>
              <strong class="mod-tokens">{{ formatCompact(mod.totalTokens) }}</strong>
              <small class="mod-calls">{{ formatNum(mod.calls) }} {{ t('capStats.colCalls') }} · {{ mod.share }}%</small>
            </div>
          </div>
        </div>
      </section>
    </div>
  </n-card>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { PieChartOutline } from '@vicons/ionicons5';
import { t, useLocale } from '@/composables/i18n';
import { compactNumberUnits } from '@/locales/compactNumberUnits';
import type { UsageBreakdownItem, UsageWindowSummary } from '@/api/capability-analytics';

const props = defineProps<{
  breakdown: UsageBreakdownItem[];
  modalities: Array<{ modality: string; calls: number; totalTokens: number; models: number }>;
  summary: UsageWindowSummary;
}>();

const { locale } = useLocale();

function formatNum(value: number) {
  return new Intl.NumberFormat('zh-CN').format(Number(value || 0));
}

function formatCompact(value: number) {
  const n = Number(value || 0);
  if (n === 0) return '0';
  if (locale.value === 'en-US') {
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
    if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
    return String(n);
  }
  if (n >= 100_000_000) return `${(n / 100_000_000).toFixed(1)}${compactNumberUnits.hundredMillion}`;
  if (n >= 10_000) return `${(n / 10_000).toFixed(1)}${compactNumberUnits.tenThousand}`;
  return formatNum(n);
}

function stageLabel(key: string): string {
  const map: Record<string, () => string> = {
    conversation: () => t('capStats.stage.conversation'),
    knowledge_wiki: () => t('capStats.stage.knowledge_wiki'),
    knowledge_graph: () => t('capStats.stage.knowledge_graph'),
    knowledge_index: () => t('capStats.stage.knowledge_index'),
    agent_reasoning: () => t('capStats.stage.agent_reasoning'),
    system_probe: () => t('capStats.stage.system_probe'),
    background_other: () => t('capStats.stage.background_other'),
  };
  return map[key] ? map[key]() : key;
}

function modalityLabel(mod: string): string {
  const map: Record<string, () => string> = {
    chat: () => t('capStats.modality.chat'),
    vision: () => t('capStats.modality.vision'),
    embedding: () => t('capStats.modality.embedding'),
    rerank: () => t('capStats.modality.rerank'),
    image: () => t('capStats.modality.image'),
  };
  return map[mod] ? map[mod]() : mod;
}

const stageItems = computed(() => {
  const defaults = ['conversation', 'knowledge_wiki', 'knowledge_graph', 'knowledge_index', 'agent_reasoning'];
  const map = new Map(props.breakdown.map((item) => [item.key, item]));
  return [...new Set([...defaults, ...map.keys()])].map((key) => map.get(key) || { key, calls: 0, totalTokens: 0, tokenShare: 0 });
});

const covered = computed(() => props.summary.coveredPromptTokens ?? props.summary.cachedTokens);
const uncachedPrompt = computed(() => Math.max(0, covered.value - props.summary.cachedTokens));
const unknownPrompt = computed(() => Math.max(0, props.summary.promptTokens - covered.value));

const ioShares = computed(() => {
  const total = Math.max(1, props.summary.promptTokens + (props.summary.completionTokens || 0));
  return {
    cached: Math.round(((props.summary.cachedTokens || 0) / total) * 1000) / 10,
    unknown: Math.round((unknownPrompt.value / total) * 1000) / 10,
    uncached: Math.round((uncachedPrompt.value / total) * 1000) / 10,
    completion: Math.round(((props.summary.completionTokens || 0) / total) * 1000) / 10,
  };
});

const modalityItems = computed(() => {
  const total = Math.max(1, props.modalities.reduce((acc, m) => acc + (m.totalTokens || 0), 0));
  return props.modalities.map((m) => ({
    ...m,
    share: Math.round(((m.totalTokens || 0) / total) * 1000) / 10,
  }));
});
</script>

<style scoped>
.panel-card {
  border-radius: 12px;
  border: 1px solid #dfe7f3;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04);
}
.panel-card :deep(.n-card-header) { padding: 13px 18px 9px; }
.panel-card :deep(.n-card__content) { padding: 0 18px 15px; }
.panel-title { color: #0f172a; font-size: 15px; font-weight: 700; display: inline-flex; align-items: center; gap: 7px; }
.sec-icon { width: 22px; height: 22px; border-radius: 6px; display: inline-flex; align-items: center; justify-content: center; font-size: 13px; background: #eef2ff; color: #4f46e5; }
.workload-grid {
  display: grid;
  grid-template-columns: 1.15fr 1fr;
  gap: 20px;
}
.workload-col { display: flex; flex-direction: column; gap: 10px; }
.right-col { justify-content: space-between; gap: 14px; }
.col-title { color: #475569; font-size: 12.5px; font-weight: 700; margin-bottom: 4px; }
.stage-list { display: flex; flex-direction: column; gap: 9px; }
.stage-row { display: flex; flex-direction: column; gap: 4px; }
.stage-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12px; }
.stage-name { display: inline-flex; align-items: center; gap: 6px; color: #1e293b; font-weight: 600; }
.stage-stats { display: inline-flex; align-items: baseline; gap: 8px; font-variant-numeric: tabular-nums; color: #64748b; }
.stage-stats strong { color: #0f172a; }
.stage-track { height: 6px; border-radius: 999px; background: #eef2f7; overflow: hidden; }
.stage-fill { height: 100%; border-radius: 999px; }
.dot { width: 8px; height: 8px; border-radius: 999px; display: inline-block; flex: 0 0 auto; }
.dot-conversation { background: #2563eb; }
.dot-knowledge_wiki { background: #8b5cf6; }
.dot-knowledge_graph { background: #0891b2; }
.dot-knowledge_index { background: #10b981; }
.dot-agent_reasoning { background: #f59e0b; }
.dot-system_probe, .dot-background_other { background: #94a3b8; }
.stacked-bar {
  display: flex;
  height: 10px;
  border-radius: 999px;
  background: #eef2f7;
  overflow: hidden;
  gap: 2px;
}
.seg { height: 100%; }
.seg-unknown { background: #94a3b8; }
.seg-cached { background: #10b981; }
.seg-prompt { background: #3b82f6; }
.seg-completion { background: #6366f1; }
.io-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 14px;
  margin-top: 8px;
  font-size: 11.5px;
  color: #475569;
  font-variant-numeric: tabular-nums;
}
.io-legend span { display: inline-flex; align-items: center; gap: 5px; }
.io-legend strong { color: #0f172a; }
.modality-chips {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.modality-chip {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px 10px;
  border-radius: 9px;
  border: 1px solid #e6edf7;
  background: #fafcff;
}
.mod-name { color: #475569; font-size: 11.5px; font-weight: 600; }
.mod-tokens { color: #0f172a; font-size: 15px; font-weight: 700; font-variant-numeric: tabular-nums; }
.mod-calls { color: #64748b; font-size: 11px; font-variant-numeric: tabular-nums; }

@media (max-width: 1100px) {
  .workload-grid { grid-template-columns: 1fr; }
}
</style>
