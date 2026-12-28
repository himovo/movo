<template>
  <n-card class="panel-card" :bordered="false">
    <template #header>
      <div class="head-bar">
        <div class="tab-group" role="tablist">
          <button type="button" class="tab-btn" :class="{ active: tab === 'tools' }" @click="tab = 'tools'">
            <n-icon :component="ConstructOutline" class="tab-ico" />
            <span>{{ t('capStats.tabTools') }}</span>
            <span class="badge">{{ tools.invocations }}</span>
          </button>
          <button type="button" class="tab-btn" :class="{ active: tab === 'skills' }" @click="tab = 'skills'">
            <n-icon :component="SparklesOutline" class="tab-ico" />
            <span>{{ t('capStats.tabSkills') }}</span>
            <span class="badge">{{ skills.invocations }}</span>
          </button>
          <button type="button" class="tab-btn" :class="{ active: tab === 'plugins' }" @click="tab = 'plugins'">
            <n-icon :component="ExtensionPuzzleOutline" class="tab-ico" />
            <span>{{ t('capStats.tabPlugins') }}</span>
            <span class="badge">{{ plugins.invocations }}</span>
          </button>
        </div>
        <div class="head-right">
          <span class="inv-text">{{ inventoryNote }}</span>
          <n-button quaternary size="small" @click="$emit('navigate', manageRoute)">
            {{ t('capStats.manageLink') }} →
          </n-button>
        </div>
      </div>
    </template>

    <div class="table-scroll">
      <table v-if="tab === 'tools' && tools.items.length" class="clean-table">
        <thead>
          <tr>
            <th>{{ t('legacy.tools_mcp') }}</th>
            <th>{{ t('capStats.colKind') }}</th>
            <th class="num">{{ t('capStats.colCalls') }}</th>
            <th class="num">{{ t('capStats.colAvgLatency') }}</th>
            <th class="num">{{ t('capStats.colSuccessRate') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in tools.items" :key="item.name">
            <td>
              <strong class="item-title">{{ item.name === 'unknown' ? t('stats.unknown') : item.kind === 'builtin' ? actionLabel(item.name) : item.name }}</strong>
              <small v-if="item.kind === 'builtin' || item.serverName" class="item-sub">
                {{ item.kind === 'builtin' ? item.name : item.serverName }}
              </small>
            </td>
            <td>
              <n-tag size="small" round :bordered="false" :type="item.kind === 'mcp' ? 'info' : 'default'">
                {{ item.name === 'unknown' ? t('stats.unknown') : item.kind === 'mcp' ? t('capStats.kindMcp') : item.kind === 'external' ? t('capStats.kindExternal') : t('capStats.kindBuiltin') }}
              </n-tag>
            </td>
            <td class="num bold">{{ formatNum(item.calls) }}</td>
            <td class="num muted">{{ formatDuration(item.avgDurationMs) }}</td>
            <td class="num">
              <n-tag v-if="item.successRate !== null" size="small" round :bordered="false" :type="item.successRate < 90 ? 'warning' : 'success'">
                {{ item.successRate.toFixed(1) }}%
              </n-tag>
              <span v-else class="muted">—</span>
            </td>
          </tr>
        </tbody>
      </table>

      <table v-else-if="tab === 'skills' && skills.items.length" class="clean-table">
        <thead>
          <tr>
            <th>{{ t('capStats.tabSkills') }}</th>
            <th>{{ t('capStats.colKind') }}</th>
            <th class="num">{{ t('dash.selections') }}</th>
            <th class="num">{{ t('capStats.colUsers') }}</th>
            <th class="num" :title="t('dash.skillHint')">{{ t('dash.linkedSuccess') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in skills.items" :key="item.id">
            <td><strong class="item-title">{{ item.name }}</strong></td>
            <td>
              <n-tag size="small" round :bordered="false">
                {{ item.kind === 'workflow' ? t('capStats.kindWorkflow') : item.kind === 'writing_style' ? t('capStats.kindWriting') : t('capStats.kindStandard') }}
              </n-tag>
            </td>
            <td class="num bold">{{ formatNum(item.calls) }}</td>
            <td class="num">{{ formatNum(item.uniqueUsers) }}</td>
            <td class="num">
              <n-tag v-if="item.successRate !== null" size="small" round :bordered="false" :type="item.successRate < 90 ? 'warning' : 'success'">
                {{ item.successRate.toFixed(1) }}%
              </n-tag>
              <span v-else class="muted" :title="t('dash.skillHint')">—</span>
            </td>
          </tr>
        </tbody>
      </table>

      <table v-else-if="tab === 'plugins' && plugins.items.length" class="clean-table">
        <thead>
          <tr>
            <th>{{ t('capStats.tabPlugins') }}</th>
            <th>{{ t('capStats.colVersion') }}</th>
            <th class="num">{{ t('capStats.colToolCount') }}</th>
            <th class="num">{{ t('capStats.colCalls') }}</th>
            <th class="num">{{ t('capStats.colUsers') }}</th>
            <th class="num">{{ t('capStats.colSuccessRate') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in plugins.items" :key="item.name">
            <td><strong class="item-title">{{ item.name }}</strong></td>
            <td class="muted">{{ item.version || '—' }}</td>
            <td class="num">{{ item.toolCount }}</td>
            <td class="num bold">{{ formatNum(item.calls) }}</td>
            <td class="num">{{ formatNum(item.uniqueUsers) }}</td>
            <td class="num">
              <n-tag v-if="item.successRate !== null" size="small" round :bordered="false" :type="item.successRate < 90 ? 'warning' : 'success'">
                {{ item.successRate.toFixed(1) }}%
              </n-tag>
              <span v-else class="muted">—</span>
            </td>
          </tr>
        </tbody>
      </table>

      <div v-else class="empty-box">{{ t('capStats.noInvocations') }}</div>
    </div>
  </n-card>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { ConstructOutline, ExtensionPuzzleOutline, SparklesOutline } from '@vicons/ionicons5';
import { t } from '@/composables/i18n';
import { actionLabel } from '@/views/analytics/usageCategory';
import type { CapabilityAnalyticsResponse } from '@/api/capability-analytics';

const props = defineProps<{
  skills: CapabilityAnalyticsResponse['skills'];
  tools: CapabilityAnalyticsResponse['tools'];
  plugins: CapabilityAnalyticsResponse['plugins'];
}>();

defineEmits<{ navigate: [route: string] }>();

const tab = ref<'tools' | 'skills' | 'plugins'>('tools');

function formatNum(value: number) {
  return new Intl.NumberFormat('zh-CN').format(Number(value || 0));
}

function formatDuration(ms: number) {
  if (!ms || ms <= 0) return '—';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

const manageRoute = computed(() => {
  if (tab.value === 'skills') return '/skills';
  if (tab.value === 'plugins') return '/dsh-plugins';
  return '/tools';
});

const inventoryNote = computed(() => {
  if (tab.value === 'skills') {
    return t('capStats.inventorySummary', { active: props.skills.enabled, total: props.skills.total });
  }
  if (tab.value === 'plugins') {
    return t('capStats.inventorySummary', { active: props.plugins.enabled, total: props.plugins.installedTotal });
  }
  return `${t('capStats.inventorySummary', { active: props.tools.active, total: props.tools.configuredTotal })} · MCP ${props.tools.mcpServers}`;
});
</script>

<style scoped>
.panel-card {
  border-radius: 12px;
  border: 1px solid #dfe7f3;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04);
}
.panel-card :deep(.n-card-header) { padding: 14px 18px 10px; }
.panel-card :deep(.n-card__content) { padding: 0 18px 16px; }
.head-bar { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.tab-group { display: inline-flex; padding: 3px; border-radius: 9px; background: #f1f5f9; gap: 3px; }
.tab-btn {
  display: inline-flex; align-items: center; gap: 6px; border: 0; border-radius: 7px; background: transparent;
  color: #64748b; font-size: 12.5px; font-weight: 600; padding: 4px 10px; cursor: pointer;
}
.tab-btn.active { background: #ffffff; color: #2563eb; box-shadow: 0 1px 2px rgba(15, 23, 42, 0.07); }
.badge {
  padding: 0 6px; border-radius: 999px; background: rgba(100, 116, 139, 0.14); font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.head-right { display: flex; align-items: center; gap: 10px; }
.inv-text { color: #64748b; font-size: 12px; font-variant-numeric: tabular-nums; }
.table-scroll { max-height: 360px; overflow: auto; }
.clean-table { width: 100%; border-collapse: collapse; font-size: 13px; font-variant-numeric: tabular-nums; }
.clean-table th {
  position: sticky; top: 0; z-index: 1; text-align: left; padding: 9px 10px; background: #f8fafd;
  color: #64748b; font-size: 12px; font-weight: 600; border-bottom: 1px solid #e6edf7;
}
.clean-table td { padding: 9px 10px; border-bottom: 1px solid #eef2f7; color: #1e293b; }
.clean-table th.num, .clean-table td.num { text-align: right; white-space: nowrap; }
.item-title { display: block; color: #0f172a; font-weight: 600; }
.item-sub { display: block; color: #64748b; font-size: 11px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.bold { font-weight: 700; color: #0f172a; }
.muted { color: #64748b; }
.empty-box { padding: 28px; text-align: center; color: #94a3b8; font-size: 13px; }
</style>
