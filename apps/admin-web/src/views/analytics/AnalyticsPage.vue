<template>
  <div class="page-stack token-stats-page">
    <div v-if="!ready && !failed" class="skeleton-shell">
      <ReportSkeleton :label="t('additional.loading')" metrics />
    </div>

    <div v-else-if="failed" class="error-state-card">
      <div class="error-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 8v5" />
          <circle cx="12" cy="16.5" r="0.8" fill="currentColor" stroke="none" />
        </svg>
      </div>
      <div class="error-title">{{ t('legacy.failed_to_load_token_stats_please_try_again_later') }}</div>
      <n-button type="primary" :loading="loading" @click="loadData">
        {{ t('tokenStats.retry') }}
      </n-button>
    </div>

    <template v-else>
      <section class="metrics-row">
        <article v-if="results?.permissions.cost" class="metric-card accent-amber">
          <div class="metric-head">
            <span class="metric-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none">
                <path d="M12 2v20M17 5H9.5c-2 0-3.5 1.5-3.5 3.5s1.5 3.5 3.5 3.5h5c2 0 3.5 1.5 3.5 3.5s-1.5 3.5-3.5 3.5H6" />
              </svg>
            </span>
            <span class="metric-label">{{ t('legacy.cost_statistics') }}</span>
            <span v-if="summary.unpricedCalls" class="metric-badge-warn" :title="t('tokenStats.unpriced', { count: summary.unpricedCalls })">
              {{ t('tokenStats.unpricedShort', { count: summary.unpricedCalls }) }}
            </span>
          </div>
          <div class="metric-value" :title="t('tokenStats.currentRate')">
            {{ formatCurrencyCosts(summary.costsByCurrency, summary.pricedCallsByCurrency) }}
          </div>
          <div class="metric-note" :title="hasPricedCalls ? costDetails : t('tokenStats.currentRate')">
            {{ hasPricedCalls ? costDetails : t('tokenStats.currentRate') }}
          </div>
        </article>

        <article class="metric-card accent-blue">
          <div class="metric-head">
            <span class="metric-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none">
                <path d="M4 19V5" />
                <path d="M4 19h16" />
                <path d="M8 15v-4" />
                <path d="M12 15V8" />
                <path d="M16 15v-6" />
              </svg>
            </span>
            <span class="metric-label">{{ t('legacy.total_tokens') }}</span>
          </div>
          <div class="metric-value">{{ formatNumber(summary.totalTokens) }}</div>
          <div class="metric-note">
            {{ t('legacy.avg_per_call', { count: formatNumber(summary.avgTokens) }) }}
          </div>
        </article>

        <article class="metric-card accent-emerald">
          <div class="metric-head">
            <span class="metric-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none">
                <path d="M4 7h12" />
                <path d="M4 12h9" />
                <path d="M4 17h6" />
                <path d="m16 14 4 3-4 3" />
              </svg>
            </span>
            <span class="metric-label">{{ t('legacy.prompt_tokens') }}</span>
          </div>
          <div class="metric-value">{{ formatNumber(summary.promptTokens) }}</div>
          <div class="metric-foot-bar">
            <span class="metric-note">{{ t('tokenStats.shareOfTotal', { ratio: promptRatioLabel }) }}</span>
            <div class="metric-progress" aria-hidden="true">
              <div class="metric-progress-fill" :style="{ width: `${promptRatio}%` }" />
            </div>
          </div>
        </article>

        <article class="metric-card accent-violet">
          <div class="metric-head">
            <span class="metric-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none">
                <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
              </svg>
            </span>
            <span class="metric-label">{{ t('legacy.completion_tokens') }}</span>
          </div>
          <div class="metric-value">{{ formatNumber(summary.completionTokens) }}</div>
          <div class="metric-foot-bar">
            <span class="metric-note">{{ t('tokenStats.shareOfTotal', { ratio: completionRatioLabel }) }}</span>
            <div class="metric-progress" aria-hidden="true">
              <div class="metric-progress-fill" :style="{ width: `${completionRatio}%` }" />
            </div>
          </div>
        </article>

        <article class="metric-card accent-cyan">
          <div class="metric-head">
            <span class="metric-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none">
                <circle cx="12" cy="12" r="9" />
                <path d="M12 7v5l3 2" />
              </svg>
            </span>
            <span class="metric-label">{{ t('legacy.last_24_hours') }}</span>
          </div>
          <div class="metric-value">{{ formatNumber(summary.last24hTokens) }}</div>
          <div class="metric-note">
            {{ t('legacy.called_llm_times', { count: formatNumber(summary.last24hCalls) }) }}
          </div>
        </article>
      </section>

      <n-card class="list-card shell-card" :bordered="false">
        <div class="list-filter-row">
          <div class="filter-toolbar">
            <div class="filter-left">
              <n-input
                v-model:value="filters.q"
                class="filter-search"
                clearable
                :placeholder="t('turns.search')"
                @keyup.enter="runSearch"
                @clear="runSearch"
              >
                <template #prefix>
                  <svg class="input-prefix-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <circle cx="11" cy="11" r="8" />
                    <path d="m21 21-4.35-4.35" />
                  </svg>
                </template>
              </n-input>

              <n-select
                :value="filters.category"
                class="filter-category"
                filterable
                :aria-label="t('usage.type')"
                :title="t('usage.hint')"
                :options="usageCategoryOptions"
                @update:value="selectUsage"
              />

              <DirectoryScopePicker :model-value="scope" @update:model-value="handleScopeChange" />

              <n-select
                v-model:value="filters.modelName"
                class="filter-select"
                clearable
                filterable
                :options="modelOptions"
                :placeholder="t('legacy.model')"
                @update:value="runSearch"
              />

              <n-select
                v-model:value="filters.status"
                class="filter-select-sm"
                clearable
                :options="localizedStatusOptions"
                :placeholder="t('legacy.status')"
                @update:value="runSearch"
              />
            </div>

            <div class="filter-right">
              <span v-if="activeFilterCount > 0" class="active-filter-pill">
                {{ t('tokenStats.activeFilters', { count: activeFilterCount }) }}
              </span>
              <n-button
                quaternary
                :disabled="activeFilterCount === 0 && !loading"
                @click="resetFilters"
              >
                <template #icon>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                    <path d="M3 3v5h5" />
                  </svg>
                </template>
                {{ t('legacy.reset') }}
              </n-button>
              <n-button type="primary" secondary :loading="loading" @click="runSearch">
                <template #icon>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <circle cx="11" cy="11" r="8" />
                    <line x1="21" y1="21" x2="16.65" y2="16.65" />
                  </svg>
                </template>
                {{ t('legacy.query') }}
              </n-button>
            </div>
          </div>
        </div>

        <div class="list-body">
          <div class="table-body">
            <n-data-table
              class="token-data-table"
              flex-height
              :loading="loading"
              :columns="columns"
              :scroll-x="1140"
              :data="items"
              :pagination="false"
              :bordered="false"
              :row-props="rowProps"
              :row-key="(row: TokenStatsItem) => row.requestId"
            >
              <template #empty>
                <div class="table-empty">
                  <n-empty :description="t('tokenStats.noRecords')">
                    <template v-if="activeFilterCount > 0" #extra>
                      <n-button size="small" secondary @click="resetFilters">
                        {{ t('legacy.reset') }}
                      </n-button>
                    </template>
                  </n-empty>
                </div>
              </template>
            </n-data-table>
          </div>

          <div class="table-pagination">
            <div class="table-total">{{ t('legacy.total_records', { count: formatNumber(total) }) }}</div>
            <n-pagination
              :page="page"
              :page-size="pageSize"
              :item-count="total"
              :page-sizes="[20, 50, 100]"
              show-size-picker
              @update:page="handlePageChange"
              @update:page-size="handlePageSizeChange"
            />
          </div>
        </div>
      </n-card>
    </template>

    <TokenTurnDrawer ref="turnDrawer" />
  </div>
</template>

<script setup lang="ts">
import { usageCategories, statusLabel, requestLabel, usageLabel, usageQuery, type UsageFilter } from './usageCategory';
import { formatCurrencyCosts } from './turnCosts';
import TokenTurnDrawer from './TokenTurnDrawer.vue';
import ReportSkeleton from '../../components/ReportSkeleton.vue';
import type { DataTableColumns } from 'naive-ui';
import { NButton, NTag, useMessage } from 'naive-ui';
import { computed, h, onMounted, reactive, ref } from 'vue';
import { t } from '@/composables/i18n';
import { formatAdminDateTime } from '@/composables/adminTimezone';
import DirectoryScopePicker from '@/components/directory/DirectoryScopePicker.vue';
import type { DirectoryScope } from '@/api/directoryScope';
import {
  fetchTokenStats,
  type TokenStatsPage,
  type TokenStatsQuery,
  type TokenStatsItem,
  type TokenStatsOption,
  type TokenStatsSummary,
} from '@/api/token-stats';

const message = useMessage();
const ready = ref(false);
const loading = ref(false);
const failed = ref(false);

const summary = ref<TokenStatsSummary>({
  totalCalls: 0,
  totalTokens: 0,
  promptTokens: 0,
  completionTokens: 0,
  avgTokens: 0,
  lastCalledAt: null,
  last24hCalls: 0,
  last24hTokens: 0,
  activeUsers: 0,
  activeDepartments: 0,
  costsByCurrency: { CNY: 0, USD: 0 },
  pricedCallsByCurrency: { CNY: 0, USD: 0 },
  avgCostsByCurrency: { CNY: 0, USD: 0 },
  last24hCostsByCurrency: { CNY: 0, USD: 0 },
  unpricedCalls: 0,
});

const hasPricedCalls = computed(() =>
  Object.values(summary.value.pricedCallsByCurrency).some((count) => count > 0),
);
const costDetails = computed(
  () =>
    `${t('tokenStats.avg')} ${formatCurrencyCosts(summary.value.avgCostsByCurrency, summary.value.pricedCallsByCurrency)} · ${t('tokenStats.last24h')} ${formatCurrencyCosts(summary.value.last24hCostsByCurrency, summary.value.pricedCallsByCurrency)}`,
);

const promptRatio = computed(() => {
  const totalTok = Number(summary.value.totalTokens || 0);
  if (totalTok <= 0) return 0;
  return Math.min(100, Math.max(0, (Number(summary.value.promptTokens || 0) / totalTok) * 100));
});
const completionRatio = computed(() => {
  const totalTok = Number(summary.value.totalTokens || 0);
  if (totalTok <= 0) return 0;
  return Math.min(100, Math.max(0, (Number(summary.value.completionTokens || 0) / totalTok) * 100));
});
const promptRatioLabel = computed(() => promptRatio.value.toFixed(1));
const completionRatioLabel = computed(() => completionRatio.value.toFixed(1));

const items = ref<TokenStatsItem[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = ref(20);

const scope = ref<DirectoryScope>({ level: 'organization', id: '', name: '' });
const modelOptions = ref<TokenStatsOption[]>([]);
const statusOptions = ref<TokenStatsOption[]>([]);

const usageCategoryOptions = computed(() =>
  usageCategories.map((value) => ({ value, label: t('usage.' + value) })),
);

const localizedStatusOptions = computed(() =>
  statusOptions.value.map((opt) => ({
    ...opt,
    label: statusLabel(opt.value),
  })),
);

const filters = reactive({
  category: 'all' as UsageFilter,
  q: '',
  modelName: null as string | null,
  status: null as string | null,
  groupBy: 'user_request',
});

const activeFilterCount = computed(() => {
  let count = 0;
  if (filters.category !== 'all') count += 1;
  if (filters.q.trim()) count += 1;
  if (scope.value.level !== 'organization' && scope.value.id) count += 1;
  if (filters.modelName) count += 1;
  if (filters.status) count += 1;
  return count;
});

const results = ref<TokenStatsPage>();
let appliedQuery: TokenStatsQuery = {};
const turnDrawer = ref<InstanceType<typeof TokenTurnDrawer>>();

function inspect(row: TokenStatsItem, expanded = false) {
  if (!results.value || loading.value) return;
  turnDrawer.value?.open(results.value, appliedQuery, row.requestId, expanded);
}

function canInspectRow(row: TokenStatsItem) {
  const rights = results.value?.permissions;
  if (!rights) return false;
  return Boolean((row.category === 'conversation' && row.userRequestId && rights.content) || rights.calls);
}

function rowProps(row: TokenStatsItem) {
  const clickable = canInspectRow(row);
  return {
    class: clickable ? 'token-row-clickable' : undefined,
    onClick: (event: MouseEvent) => {
      if (!clickable) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('button, a, .n-button, .action-link')) return;
      const rights = results.value?.permissions;
      const hasContent = Boolean(row.category === 'conversation' && row.userRequestId && rights?.content);
      inspect(row, !hasContent);
    },
  };
}

function statusTagType(value: string) {
  const key = String(value || '');
  if (key === 'completed') return 'success';
  if (key === 'user_cancelled') return 'warning';
  return 'error';
}

function formatNumber(value: number) {
  return new Intl.NumberFormat('zh-CN').format(Number(value || 0));
}

function formatDuration(ms: number | null | undefined) {
  const value = Number(ms || 0);
  if (!value || value <= 0) return '';
  if (value < 1000) return `${Math.round(value)} ms`;
  return `${(value / 1000).toFixed(1)} s`;
}

function formatTime(value: string | null) {
  return formatAdminDateTime(value, '—');
}

const columns = computed<DataTableColumns<TokenStatsItem>>(() => [
  {
    title: t('legacy.time'),
    key: 'createdAt',
    width: 156,
    render: (row) => h('span', { class: 'cell-time' }, formatTime(row.createdAt)),
  },
  {
    title: t('legacy.user_9ba763e'),
    key: 'userName',
    width: 168,
    ellipsis: { tooltip: true },
    render: (row) =>
      h('div', { class: 'user-cell' }, [
        h('div', { class: 'user-name' }, row.userName || t('legacy.unknown_user')),
        h('div', { class: 'user-dept' }, row.departmentName || t('legacy.no_dept')),
      ]),
  },
  {
    title: t('usage.type'),
    key: 'category',
    width: 144,
    ellipsis: { tooltip: true },
    render: (row) =>
      h(
        NTag,
        {
          size: 'small',
          bordered: false,
          round: true,
          type: row.category === 'conversation' ? 'info' : 'default',
          class: 'usage-pill',
        },
        { default: () => usageLabel(row) },
      ),
  },
  {
    title: t('legacy.status'),
    key: 'status',
    width: 96,
    render: (row) =>
      h(
        NTag,
        {
          size: 'small',
          bordered: false,
          round: true,
          type: statusTagType(row.status),
        },
        { default: () => statusLabel(row.status) },
      ),
  },
  {
    title: t('Tokens'),
    key: 'tokens',
    width: 184,
    render: (row) => {
      const totalTok = Number(row.totalTokens || 0);
      const pPct = totalTok > 0 ? Math.min(100, (Number(row.promptTokens || 0) / totalTok) * 100) : 0;
      return h('div', { class: 'token-cell' }, [
        h('div', { class: 'token-total' }, formatNumber(totalTok)),
        h('div', { class: 'token-breakdown' }, [
          h('span', { class: 'token-part' }, [
            h('i', { class: 'token-dot dot-prompt' }),
            `${t('tokenStats.promptShort')} ${formatNumber(row.promptTokens)}`,
          ]),
          h('span', { class: 'token-sep' }, '·'),
          h('span', { class: 'token-part' }, [
            h('i', { class: 'token-dot dot-completion' }),
            `${t('tokenStats.completionShort')} ${formatNumber(row.completionTokens)}`,
          ]),
        ]),
        h('div', { class: 'token-mini-bar', 'aria-hidden': 'true' }, [
          h('span', { class: 'bar-prompt', style: { width: `${pPct}%` } }),
          h('span', { class: 'bar-completion', style: { width: `${Math.max(0, 100 - pPct)}%` } }),
        ]),
      ]);
    },
  },
  {
    title: t('usage.requestModel'),
    key: 'requestTitle',
    minWidth: 260,
    render: (row) => {
      const label = requestLabel(row);
      const durationText = formatDuration(row.durationMs);
      const showSubMeta = (row.category === 'conversation' && row.modelName) || durationText;
      return h('div', { class: 'request-cell' }, [
        h('div', { class: 'request-title-row' }, [
          h('span', { class: 'request-title', title: label }, label),
          row.calls && row.calls > 1
            ? h('span', { class: 'calls-count-badge' }, t('legacy.called_llm_times', { count: row.calls }))
            : null,
        ]),
        showSubMeta
          ? h('div', { class: 'request-sub' }, [
              row.category === 'conversation' && row.modelName
                ? h('span', { class: 'request-model-chip', title: row.modelName }, row.modelName)
                : null,
              durationText ? h('span', { class: 'request-duration' }, durationText) : null,
            ])
          : null,
      ]);
    },
  },
  {
    title: t('legacy.actions'),
    key: 'actions',
    width: 176,
    fixed: 'right',
    render: (row) => {
      const rights = results.value?.permissions;
      const hasContent = Boolean(row.category === 'conversation' && row.userRequestId && rights?.content);
      const unlinked = row.category === 'conversation' && !row.userRequestId;
      return h('div', { class: 'action-row' }, [
        hasContent
          ? h(
              NButton,
              {
                size: 'tiny',
                type: 'primary',
                secondary: true,
                onClick: () => inspect(row, false),
              },
              { default: () => t('legacy.view_content') },
            )
          : null,
        rights?.calls
          ? h(
              NButton,
              {
                size: 'tiny',
                quaternary: true,
                onClick: () => inspect(row, true),
              },
              { default: () => t('audit.timeline') },
            )
          : null,
        unlinked && !rights?.calls
          ? h(NTag, { size: 'small', bordered: false }, { default: () => t('turns.unknown') })
          : null,
      ]);
    },
  },
]);

let sequence = 0;
async function loadData() {
  const seq = ++sequence;
  loading.value = true;
  try {
    const query: TokenStatsQuery = {
      q: filters.q.trim(),
      departmentId: scope.value.level === 'department' ? scope.value.id : '',
      userId: scope.value.level === 'user' ? scope.value.id : '',
      modelName: filters.modelName || '',
      status: filters.status || '',
      offset: (page.value - 1) * pageSize.value,
      limit: pageSize.value,
      groupBy: filters.groupBy,
      ...usageQuery(filters.category),
    };
    const data = await fetchTokenStats(query);
    if (seq !== sequence) return;
    results.value = data;
    appliedQuery = query;
    failed.value = false;
    ready.value = true;
    summary.value = data.summary;
    items.value = data.items;
    total.value = data.total;
    modelOptions.value = data.filterOptions.models || [];
    statusOptions.value = data.filterOptions.statuses || [];
  } catch (error) {
    console.error(error);
    if (seq !== sequence) return;
    failed.value = true;
    message.error(t('legacy.failed_to_load_token_stats_please_try_again_later'));
  } finally {
    if (seq === sequence) loading.value = false;
  }
}

function selectUsage(value: UsageFilter) {
  filters.category = value;
  runSearch();
}

function handleScopeChange(nextScope: DirectoryScope) {
  scope.value = nextScope;
  runSearch();
}

function runSearch() {
  page.value = 1;
  void loadData();
}

function resetFilters() {
  filters.category = 'all';
  filters.q = '';
  scope.value = { level: 'organization', id: '', name: '' };
  filters.modelName = null;
  filters.status = null;
  filters.groupBy = 'user_request';
  page.value = 1;
  void loadData();
}

function handlePageChange(nextPage: number) {
  page.value = nextPage;
  void loadData();
}

function handlePageSizeChange(nextSize: number) {
  pageSize.value = nextSize;
  page.value = 1;
  void loadData();
}

onMounted(() => {
  void loadData();
});
</script>

<style scoped>
.token-stats-page {
  display: flex;
  flex-direction: column;
  height: calc(100vh - 64px);
  min-height: 0;
  min-width: 0;
  gap: 14px;
  overflow: hidden;
  padding: 16px 20px;
}

.skeleton-shell {
  padding: 4px 0;
}

.error-state-card {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 14px;
  padding: 48px 24px;
  border-radius: 14px;
  border: 1px solid #dfe7f3;
  background: #ffffff;
}

.error-icon {
  width: 48px;
  height: 48px;
  border-radius: 12px;
  background: #fff1f2;
  color: #e11d48;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.error-icon svg {
  width: 24px;
  height: 24px;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.error-title {
  color: #334155;
  font-size: 14px;
  font-weight: 500;
}

/* KPI Metrics Row — aligned with DashboardPage design language */
.metrics-row {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(195px, 1fr));
  gap: 12px;
  flex: 0 0 auto;
}

.metric-card {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  min-height: 112px;
  padding: 14px 16px;
  border: 1px solid #dfe7f3;
  border-radius: 12px;
  background: #ffffff;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.03);
  transition: border-color 0.2s ease, box-shadow 0.2s ease;
}

.metric-card:hover {
  border-color: #c5d5f2;
  box-shadow: 0 6px 16px rgba(24, 52, 108, 0.06);
}

.metric-head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.metric-icon {
  flex: 0 0 auto;
  width: 28px;
  height: 28px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.metric-icon svg {
  width: 15px;
  height: 15px;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.accent-amber .metric-icon {
  background: #fff4e5;
  color: #d97706;
}

.accent-blue .metric-icon {
  background: #eef4ff;
  color: #2563eb;
}

.accent-emerald .metric-icon {
  background: #ecfdf5;
  color: #059669;
}

.accent-violet .metric-icon {
  background: #f5f3ff;
  color: #7c3aed;
}

.accent-cyan .metric-icon {
  background: #ecfeff;
  color: #0891b2;
}

.metric-label {
  color: #64748b;
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.metric-badge-warn {
  margin-left: auto;
  flex: 0 0 auto;
  padding: 1px 7px;
  border-radius: 999px;
  background: #fef3c7;
  color: #b45309;
  font-size: 11px;
  font-weight: 600;
}

.metric-value {
  margin-top: 10px;
  color: #0f172a;
  font-size: 24px;
  font-weight: 700;
  line-height: 1.2;
  letter-spacing: -0.02em;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.metric-note {
  margin-top: 6px;
  color: #64748b;
  font-size: 12px;
  line-height: 1.4;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-variant-numeric: tabular-nums;
}

.metric-foot-bar {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin-top: 6px;
}

.metric-foot-bar .metric-note {
  margin-top: 0;
}

.metric-progress {
  height: 4px;
  border-radius: 999px;
  background: #eef2f7;
  overflow: hidden;
}

.metric-progress-fill {
  height: 100%;
  border-radius: 999px;
  transition: width 0.3s ease;
}

.accent-emerald .metric-progress-fill {
  background: #10b981;
}

.accent-violet .metric-progress-fill {
  background: #8b5cf6;
}

/* Main Table Card */
.shell-card {
  border-radius: 12px;
  border: 1px solid #dfe7f3;
  background: #ffffff;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04);
}

.list-card {
  width: 100%;
  margin: 0;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.list-card :deep(.n-card__content) {
  height: 100%;
  display: flex;
  flex-direction: column;
  min-height: 0;
  padding: 0 !important;
}

.list-filter-row {
  flex: 0 0 auto;
  padding: 12px 16px;
  border-bottom: 1px solid #edf1f7;
  background: #fafcff;
}

.filter-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.filter-left {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  flex: 1 1 auto;
  min-width: 0;
}

.filter-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 0 0 auto;
}

.input-prefix-icon {
  width: 14px;
  height: 14px;
  color: #94a3b8;
}

.filter-search {
  flex: 1 1 220px;
  min-width: 200px;
  max-width: 300px;
}

.filter-category {
  width: 176px;
}

.filter-select {
  width: 164px;
}

.filter-select-sm {
  width: 118px;
}

.active-filter-pill {
  padding: 2px 9px;
  border-radius: 999px;
  background: #eef4ff;
  color: #2563eb;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}

.list-body {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.table-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
}

.token-data-table {
  height: 100%;
}

.token-data-table :deep(.n-data-table-th) {
  background: #f8fafd;
  color: #475569;
  font-size: 12px;
  font-weight: 600;
  padding: 10px 14px;
}

.token-data-table :deep(.n-data-table-td) {
  padding: 10px 14px;
  vertical-align: middle;
}

.token-data-table :deep(.token-row-clickable td) {
  cursor: pointer;
  transition: background-color 0.15s ease;
}

.token-data-table :deep(.token-row-clickable:hover td) {
  background-color: #f4f7ff !important;
}

.table-empty {
  padding: 40px 0;
}

.table-pagination {
  flex: 0 0 auto;
  padding: 10px 16px;
  border-top: 1px solid #edf1f7;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  background: #ffffff;
}

.table-total {
  color: #64748b;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

/* Table Cells */
.cell-time {
  color: #475569;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.user-cell {
  min-width: 0;
}

.user-name {
  color: #0f172a;
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.user-dept {
  margin-top: 1px;
  color: #64748b;
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.usage-pill {
  max-width: 100%;
}

.token-cell {
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-variant-numeric: tabular-nums;
}

.token-total {
  color: #0f172a;
  font-size: 13px;
  font-weight: 700;
  line-height: 1.25;
}

.token-breakdown {
  display: flex;
  align-items: center;
  gap: 5px;
  color: #64748b;
  font-size: 11.5px;
  line-height: 1.2;
  white-space: nowrap;
}

.token-part {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.token-sep {
  color: #cbd5e1;
}

.token-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  display: inline-block;
}

.dot-prompt {
  background: #10b981;
}

.dot-completion {
  background: #8b5cf6;
}

.token-mini-bar {
  display: flex;
  height: 3px;
  width: 100%;
  max-width: 132px;
  border-radius: 999px;
  overflow: hidden;
  background: #eef2f7;
  margin-top: 1px;
}

.bar-prompt {
  background: #10b981;
}

.bar-completion {
  background: #8b5cf6;
}

.request-cell {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.request-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.request-title {
  color: #0f172a;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.35;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.calls-count-badge {
  flex: 0 0 auto;
  padding: 1px 7px;
  border-radius: 999px;
  background: #eef4ff;
  color: #2563eb;
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.request-sub {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  font-size: 11.5px;
  color: #64748b;
}

.request-model-chip {
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  padding: 0 6px;
  border-radius: 4px;
  background: #f1f5f9;
  color: #475569;
}

.request-duration {
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

@media (max-height: 820px) {
  .token-stats-page {
    padding: 12px 16px;
    gap: 10px;
  }

  .metric-card {
    min-height: 94px;
    padding: 11px 14px;
  }

  .metric-value {
    margin-top: 6px;
    font-size: 21px;
  }
}
</style>
