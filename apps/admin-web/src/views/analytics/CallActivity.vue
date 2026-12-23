<template>
  <div class="call-step" :class="{ 'is-last': isLast, 'is-open': open }">
    <div class="step-rail" aria-hidden="true">
      <span class="step-node" :class="{ 'node-error': call.status !== 'completed' }">{{ number }}</span>
      <span v-if="!isLast" class="step-line" />
    </div>

    <div class="step-card">
      <button type="button" class="step-head" :aria-expanded="open" @click="open = !open">
        <div class="step-main">
          <div class="step-title-row">
            <strong class="step-title">{{ label || t('audit.call', { n: number }) }}</strong>
            <span v-if="call.status !== 'completed'" class="step-status-err">{{ statusLabel(call.status) }}</span>
          </div>
          <div v-if="call.caption" class="step-caption">{{ call.caption }}</div>
        </div>

        <div class="step-metrics">
          <span class="step-tokens">{{ call.totalTokens.toLocaleString() }} Tokens</span>
          <span class="step-duration">{{ formatDuration(call.durationMs) }}</span>
        </div>

        <svg
          class="step-chevron"
          :class="{ open }"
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
      </button>

      <div v-if="open" class="step-technical">
        <div class="tech-row">
          <span class="tech-label">{{ t('legacy.model') }}</span>
          <span class="tech-val mono">{{ call.modelName || '—' }}</span>
        </div>
        <div class="tech-row">
          <span class="tech-label">{{ t('legacy.time') }}</span>
          <span class="tech-val">{{ formatAdminDateTime(call.createdAt, '—') }} · {{ statusLabel(call.status) }}</span>
        </div>
        <div class="tech-row">
          <span class="tech-label">Tokens</span>
          <span class="tech-val">
            {{ t('legacy.prompt_tokens') }} {{ call.promptTokens.toLocaleString() }} ·
            {{ t('legacy.completion_tokens') }} {{ call.completionTokens.toLocaleString() }}
          </span>
        </div>
        <div class="tech-row">
          <span class="tech-label">Request ID</span>
          <span class="tech-val mono tech-id-row">
            <span>{{ call.requestId }}</span>
            <button type="button" class="copy-id-btn" @click.stop="copyRequestId">
              {{ copied ? t('tokenStats.copied') : t('tokenStats.copy') }}
            </button>
          </span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { formatAdminDateTime } from '@/composables/adminTimezone';
import { t } from '@/composables/i18n';
import type { TokenStatsItem } from '@/api/token-stats';
import { actionLabel, stageLabel, statusLabel } from './usageCategory';

const props = defineProps<{ call: TokenStatsItem; number: number; isLast?: boolean }>();
const open = ref(false);
const copied = ref(false);
let copyTimer: ReturnType<typeof setTimeout> | undefined;

const label = computed(() => {
  const call = props.call;
  if (call.tools?.length) return t('audit.requested', { name: call.tools.map(actionLabel).join(', ') });
  if (call.callKind === 'text') return t('audit.text');
  return call.stage === 'dsh_agent_turn' ? '' : stageLabel(call);
});

function formatDuration(ms: number) {
  const value = Number(ms || 0);
  if (value < 1000) return `${Math.round(value).toLocaleString()} ms`;
  return `${(value / 1000).toFixed(2)} s`;
}

async function copyRequestId() {
  try {
    await navigator.clipboard.writeText(props.call.requestId);
    copied.value = true;
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      copied.value = false;
    }, 1500);
  } catch {
    // Ignore clipboard failure silently.
  }
}

onBeforeUnmount(() => {
  clearTimeout(copyTimer);
});
</script>

<style scoped>
.call-step {
  display: flex;
  gap: 10px;
  padding-bottom: 10px;
}

.call-step.is-last {
  padding-bottom: 0;
}

.step-rail {
  display: flex;
  flex-direction: column;
  align-items: center;
  flex: 0 0 22px;
  padding-top: 8px;
}

.step-node {
  width: 22px;
  height: 22px;
  border-radius: 999px;
  background: #eef4ff;
  color: #2563eb;
  font-size: 11px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
}

.step-node.node-error {
  background: #fee2e2;
  color: #dc2626;
}

.step-line {
  width: 1.5px;
  flex: 1;
  background: #e2e8f0;
  margin-top: 4px;
}

.step-card {
  flex: 1;
  min-width: 0;
  border: 1px solid #e6ecf5;
  border-radius: 8px;
  background: #fafcff;
  overflow: hidden;
  transition: border-color 0.15s ease;
}

.step-card:hover {
  border-color: #cbd8ee;
}

.step-head {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 12px;
  border: 0;
  background: transparent;
  cursor: pointer;
  text-align: left;
}

.step-main {
  flex: 1;
  min-width: 0;
}

.step-title-row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.step-title {
  color: #1e293b;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.step-status-err {
  padding: 0 6px;
  border-radius: 999px;
  background: #fee2e2;
  color: #dc2626;
  font-size: 11px;
  font-weight: 600;
}

.step-caption {
  margin-top: 2px;
  color: #64748b;
  font-size: 12px;
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.step-metrics {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.step-tokens {
  color: #0f172a;
  font-size: 12.5px;
  font-weight: 600;
}

.step-duration {
  color: #64748b;
  font-size: 11.5px;
}

.step-chevron {
  flex: 0 0 auto;
  width: 14px;
  height: 14px;
  color: #94a3b8;
  transition: transform 0.18s ease;
}

.step-chevron.open {
  transform: rotate(90deg);
}

.step-technical {
  padding: 10px 12px;
  border-top: 1px solid #e6ecf5;
  background: #f4f7fb;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
}

.tech-row {
  display: grid;
  grid-template-columns: 76px minmax(0, 1fr);
  gap: 8px;
  align-items: baseline;
}

.tech-label {
  color: #64748b;
  font-weight: 500;
}

.tech-val {
  color: #334155;
  overflow-wrap: anywhere;
  font-variant-numeric: tabular-nums;
}

.tech-val.mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px;
}

.tech-id-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.copy-id-btn {
  flex: 0 0 auto;
  border: 1px solid #d5dfee;
  border-radius: 5px;
  background: #ffffff;
  color: #475569;
  font-size: 11px;
  padding: 1px 7px;
  cursor: pointer;
}

.copy-id-btn:hover {
  border-color: #93c5fd;
  color: #2563eb;
}
</style>
