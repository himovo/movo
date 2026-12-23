<template>
  <section v-if="data?.total && summary" class="usage-card">
    <div class="usage-metrics">
      <div class="usage-metric-block">
        <span class="usage-metric-label">{{ t('turns.total') }}</span>
        <strong class="usage-metric-value">{{ summary.totalTokens.toLocaleString() }}</strong>
        <div class="usage-token-sub">
          <span><i class="dot dot-prompt" />{{ t('tokenStats.promptShort') }} {{ summary.promptTokens.toLocaleString() }}</span>
          <span class="sep">·</span>
          <span><i class="dot dot-completion" />{{ t('tokenStats.completionShort') }} {{ summary.completionTokens.toLocaleString() }}</span>
        </div>
      </div>

      <div v-if="data.permissions.cost" class="usage-metric-block usage-cost-block">
        <span class="usage-metric-label">{{ t('turns.cost') }}</span>
        <strong class="usage-metric-value">
          {{ formatCurrencyCosts(summary.costsByCurrency, summary.pricedCallsByCurrency) }}
        </strong>
        <span v-if="summary.unpricedCalls" class="unpriced-pill">
          {{ t('tokenStats.unpricedShort', { count: summary.unpricedCalls }) }}
        </span>
      </div>
    </div>

    <div class="usage-ratio-bar" aria-hidden="true">
      <span class="ratio-prompt" :style="{ width: `${promptPct}%` }" />
      <span class="ratio-completion" :style="{ width: `${Math.max(0, 100 - promptPct)}%` }" />
    </div>

    <div v-if="summary.totalTokens >= 100000 && summary.promptTokens >= summary.totalTokens * 0.9" class="usage-insight">
      {{
        t('audit.share', {
          ratio: ((100 * summary.promptTokens) / summary.totalTokens).toFixed(2),
          count: Math.round(summary.promptTokens / data.total).toLocaleString(),
        })
      }}
    </div>

    <div class="timeline-section">
      <button type="button" class="timeline-toggle" :aria-expanded="isOpen" @click="isOpen = !isOpen">
        <span class="toggle-left">
          <svg
            class="chevron"
            :class="{ open: isOpen }"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="m9 18 6-6-6-6" />
          </svg>
          <span class="toggle-title">{{ t('audit.timeline') }}</span>
        </span>
        <span class="toggle-count">{{ t('legacy.called_llm_times', { count: data.total }) }}</span>
      </button>

      <div v-if="isOpen" class="timeline-body">
        <div v-if="unknown" class="timeline-note">{{ t('audit.incomplete') }}</div>
        <div :key="page" class="calls-list">
          <CallActivity
            v-for="(call, i) in data.items"
            :key="call.requestId"
            :call="call"
            :number="data.offset + i + 1"
            :is-last="i === data.items.length - 1"
          />
        </div>
        <div v-if="data.total > size" class="timeline-pager">
          <n-pagination
            :page="page"
            :page-size="size"
            :item-count="data.total"
            :disabled="busy"
            size="small"
            @update:page="load"
          />
        </div>
      </div>
    </div>
  </section>

  <div v-else-if="busy" class="usage-loading">
    <n-spin size="small" />
  </div>
  <div v-else class="usage-empty">
    {{ t(failed ? 'legacy.failed_to_load_call_details' : 'turns.missing') }}
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { fetchTokenStats, type TokenStatsItem, type TokenStatsPage } from '@/api/token-stats';
import CallActivity from './CallActivity.vue';
import { t } from '@/composables/i18n';
import { formatCurrencyCosts } from './turnCosts';

const props = defineProps<{ row: TokenStatsItem; model?: string; expanded: boolean }>();
const size = 5;
const page = ref(1);
const busy = ref(false);
const failed = ref(false);
const data = ref<TokenStatsPage>();
const isOpen = ref(props.expanded);

watch(
  () => props.expanded,
  (val) => {
    isOpen.value = val;
  },
);

const unknown = computed(
  () =>
    data.value?.permissions.execution &&
    data.value.items.some(
      (item) => item.stage === 'dsh_agent_turn' && !item.caption && !item.callKind && !item.tools?.length,
    ),
);
const summary = computed(() => data.value?.summary);
const promptPct = computed(() => {
  const totalTok = Number(summary.value?.totalTokens || 0);
  if (totalTok <= 0) return 0;
  return Math.min(100, Math.max(0, (Number(summary.value?.promptTokens || 0) / totalTok) * 100));
});

async function load(next: number) {
  busy.value = true;
  try {
    const key = props.row.userRequestId ? { userRequestId: props.row.userRequestId } : { callId: props.row.requestId };
    data.value = await fetchTokenStats({
      ...key,
      modelName: props.model,
      groupBy: 'request',
      offset: (next - 1) * size,
      limit: size,
    });
    page.value = next;
  } catch {
    data.value = undefined;
    failed.value = true;
  } finally {
    busy.value = false;
  }
}
void load(1);
</script>

<style scoped>
.usage-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px 16px;
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  background: #ffffff;
}

.usage-metrics {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.usage-metric-block {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.usage-cost-block {
  align-items: flex-end;
  text-align: right;
}

.usage-metric-label {
  color: #64748b;
  font-size: 12px;
  font-weight: 500;
}

.usage-metric-value {
  color: #0f172a;
  font-size: 18px;
  font-weight: 700;
  line-height: 1.25;
  font-variant-numeric: tabular-nums;
}

.usage-token-sub {
  display: flex;
  align-items: center;
  gap: 6px;
  color: #64748b;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.usage-token-sub .sep {
  color: #cbd5e1;
}

.dot {
  display: inline-block;
  width: 6px;
  height: 6px;
  border-radius: 999px;
  margin-right: 4px;
  vertical-align: middle;
}

.dot-prompt {
  background: #10b981;
}

.dot-completion {
  background: #8b5cf6;
}

.unpriced-pill {
  padding: 1px 7px;
  border-radius: 999px;
  background: #fef3c7;
  color: #b45309;
  font-size: 11px;
  font-weight: 600;
}

.usage-ratio-bar {
  display: flex;
  height: 5px;
  border-radius: 999px;
  overflow: hidden;
  background: #eef2f7;
}

.ratio-prompt {
  background: #10b981;
}

.ratio-completion {
  background: #8b5cf6;
}

.usage-insight {
  padding: 8px 12px;
  border-radius: 8px;
  background: #eff6ff;
  color: #1d4ed8;
  font-size: 12px;
  line-height: 1.5;
}

.timeline-section {
  border-top: 1px solid #edf2f7;
  padding-top: 10px;
}

.timeline-toggle {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 2px;
  border: 0;
  background: transparent;
  cursor: pointer;
  color: #2563eb;
  font-size: 13px;
  font-weight: 600;
}

.timeline-toggle:hover {
  color: #1d4ed8;
}

.toggle-left {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.chevron {
  width: 15px;
  height: 15px;
  transition: transform 0.18s ease;
}

.chevron.open {
  transform: rotate(90deg);
}

.toggle-count {
  padding: 2px 8px;
  border-radius: 999px;
  background: #eef4ff;
  color: #2563eb;
  font-size: 11.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.timeline-body {
  margin-top: 10px;
}

.timeline-note {
  margin-bottom: 10px;
  padding: 8px 10px;
  border-radius: 6px;
  background: #f8fafc;
  color: #64748b;
  font-size: 12px;
}

.calls-list {
  max-height: 46vh;
  overflow-y: auto;
  padding-right: 4px;
}

.timeline-pager {
  margin-top: 10px;
  display: flex;
  justify-content: flex-end;
}

.usage-loading {
  display: flex;
  justify-content: center;
  padding: 16px 0;
}

.usage-empty {
  padding: 12px 14px;
  border-radius: 8px;
  background: #f8fafc;
  color: #64748b;
  font-size: 12.5px;
}
</style>
