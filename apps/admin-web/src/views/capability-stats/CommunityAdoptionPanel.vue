<template>
  <n-card class="panel-card adoption-card" :bordered="false">
    <template #header>
      <div class="panel-header">
        <div class="header-left">
          <span class="panel-title">
            <span class="sec-icon" aria-hidden="true"><n-icon :component="PeopleOutline" /></span>
            <span>{{ t('capStats.adopt.title') }}</span>
          </span>
          <div class="tab-pills" role="tablist">
            <button
              type="button"
              class="tab-pill"
              :class="{ active: activeTab === 'depts' }"
              @click="activeTab = 'depts'"
            >
              {{ t('capStats.adopt.tabDepts') }}
            </button>
            <button
              type="button"
              class="tab-pill"
              :class="{ active: activeTab === 'users' }"
              @click="activeTab = 'users'"
            >
              {{ t('capStats.adopt.tabUsers') }}
            </button>
          </div>
        </div>
        <n-button quaternary size="tiny" @click="$emit('navigate', '/organizations/users')">
          {{ t('capStats.manageLink') }} →
        </n-button>
      </div>
    </template>

    <div class="adoption-strip">
      <div class="strip-labels">
        <span class="strip-base">{{ t('capStats.adopt.enabledBase', { count: adoption.enabledUsers }) }}</span>
        <div class="strip-legend">
          <span class="leg-active">
            <i class="dot dot-active" />
            {{
              t('capStats.adopt.activeBar', {
                count: adoption.directoryActiveUsers,
                rate: adoption.penetrationRate === null ? '—' : `${adoption.penetrationRate}%`,
              })
            }}
          </span>
          <span class="leg-inactive">
            <i class="dot dot-inactive" />
            {{ t('capStats.adopt.inactiveBar', { count: adoption.inactiveUsers }) }}
          </span>
        </div>
      </div>
      <div class="strip-track">
        <div
          class="strip-fill"
          :style="{ width: `${Math.min(100, Math.max(0, adoption.penetrationRate || 0))}%` }"
        />
      </div>
    </div>

    <div v-if="activeTab === 'depts'" class="table-wrap">
      <table v-if="adoption.departments.length" class="ops-table">
        <thead>
          <tr>
            <th>{{ t('capStats.adopt.colDept') }}</th>
            <th class="num">{{ t('capStats.adopt.colMembers') }}</th>
            <th>{{ t('capStats.adopt.colPenetration') }}</th>
            <th class="num">{{ t('capStats.adopt.colSessionsTasks') }}</th>
            <th class="num">{{ t('capStats.colCalls') }}</th>
            <th class="num">{{ t('capStats.colTokenShare') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="dept in adoption.departments" :key="dept.departmentId">
            <td class="name-cell">
              <strong>{{ dept.isUnassigned ? t('legacy.no_dept') : dept.departmentName }}</strong>
            </td>
            <td class="num">
              <strong>{{ dept.activeUsers }}</strong>
              <span class="muted"> / {{ dept.memberCount }}</span>
            </td>
            <td class="rate-cell">
              <template v-if="dept.penetrationRate !== null">
                <div class="mini-bar">
                  <div class="mini-fill" :style="{ width: `${Math.min(100, dept.penetrationRate)}%` }" />
                </div>
                <span class="rate-num">{{ dept.penetrationRate.toFixed(1) }}%</span>
              </template>
              <span v-else class="muted">—</span>
            </td>
            <td class="num">{{ formatNum(dept.sessions) }} / {{ formatNum(dept.tasks) }}</td>
            <td class="num">{{ formatNum(dept.calls) }}</td>
            <td class="num">
              <strong>{{ formatCompact(dept.totalTokens) }}</strong>
              <span class="muted"> ({{ dept.tokenShare.toFixed(1) }}%)</span>
            </td>
          </tr>
        </tbody>
      </table>
      <div v-else class="empty-box">{{ t('capStats.adopt.emptyDepts') }}</div>
    </div>

    <div v-else class="table-wrap">
      <table v-if="adoption.topUsers.length" class="ops-table">
        <thead>
          <tr>
            <th>{{ t('capStats.adopt.colUser') }}</th>
            <th>{{ t('capStats.adopt.colPrimaryDept') }}</th>
            <th class="num">{{ t('capStats.adopt.colSessions') }}</th>
            <th class="num">{{ t('capStats.adopt.colTasks') }}</th>
            <th class="num">{{ t('capStats.colCalls') }}</th>
            <th class="num">{{ t('capStats.colTokenShare') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="u in adoption.topUsers" :key="u.userId">
            <td class="name-cell"><strong>{{ u.name }}</strong></td>
            <td>{{ u.isUnassigned || !u.departmentName ? t('legacy.no_dept') : u.departmentName }}</td>
            <td class="num">{{ formatNum(u.sessions) }}</td>
            <td class="num">{{ formatNum(u.tasks) }}</td>
            <td class="num">{{ formatNum(u.calls) }}</td>
            <td class="num">
              <strong>{{ formatCompact(u.totalTokens) }}</strong>
              <span class="muted"> ({{ u.tokenShare.toFixed(1) }}%)</span>
            </td>
          </tr>
        </tbody>
      </table>
      <div v-else class="empty-box">{{ t('capStats.adopt.emptyUsers') }}</div>
    </div>

    <p class="footnote">
      {{
        adoption.backgroundUsage.calls > 0
          ? t('capStats.adopt.bgNote', {
              calls: formatNum(adoption.backgroundUsage.calls),
              tokens: formatCompact(adoption.backgroundUsage.totalTokens),
              share: adoption.backgroundUsage.tokenShare.toFixed(1),
            })
          : t('capStats.adopt.primaryHint')
      }}
    </p>
  </n-card>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { PeopleOutline } from '@vicons/ionicons5';
import { t, useLocale } from '@/composables/i18n';
import { compactNumberUnits } from '@/locales/compactNumberUnits';
import type { CommunityAdoptionSummary } from '@/api/capability-analytics';

defineProps<{
  adoption: CommunityAdoptionSummary;
}>();

defineEmits<{ navigate: [route: string] }>();

const { locale } = useLocale();
const activeTab = ref<'depts' | 'users'>('depts');

function formatNum(value: number) {
  return new Intl.NumberFormat('zh-CN').format(Number(value || 0));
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
</script>

<style scoped>
.panel-card {
  height: 100%;
  border-radius: 12px;
  border: 1px solid #dfe7f3;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04);
}
.panel-card :deep(.n-card-header) { padding: 12px 18px 8px; }
.panel-card :deep(.n-card__content) {
  padding: 0 18px 13px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.panel-header { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.header-left { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.panel-title { color: #0f172a; font-size: 15px; font-weight: 700; display: inline-flex; align-items: center; gap: 7px; }
.sec-icon { width: 22px; height: 22px; border-radius: 6px; display: inline-flex; align-items: center; justify-content: center; font-size: 13px; background: #ecfeff; color: #0891b2; }
.tab-pills { display: inline-flex; padding: 2px; border-radius: 8px; background: #f1f5f9; gap: 2px; }
.tab-pill {
  border: 0; border-radius: 6px; background: transparent; color: #64748b;
  font-size: 12px; font-weight: 600; padding: 3px 10px; cursor: pointer;
}
.tab-pill.active { background: #ffffff; color: #2563eb; box-shadow: 0 1px 2px rgba(15, 23, 42, 0.06); }
.adoption-strip {
  padding: 8px 12px; border-radius: 9px; background: #f8fafd; border: 1px solid #e8eef7;
  display: flex; flex-direction: column; gap: 6px;
}
.strip-labels { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; font-size: 12px; }
.strip-base { color: #334155; font-weight: 700; }
.strip-legend { display: inline-flex; align-items: center; gap: 14px; font-variant-numeric: tabular-nums; }
.leg-active { color: #059669; font-weight: 600; display: inline-flex; align-items: center; gap: 5px; }
.leg-inactive { color: #64748b; display: inline-flex; align-items: center; gap: 5px; }
.dot { width: 8px; height: 8px; border-radius: 999px; display: inline-block; }
.dot-active { background: #10b981; }
.dot-inactive { background: #cbd5e1; }
.strip-track { height: 7px; border-radius: 999px; background: #e2e8f0; overflow: hidden; }
.strip-fill { height: 100%; border-radius: 999px; background: linear-gradient(90deg, #10b981 0%, #059669 100%); }
.table-wrap { max-height: 244px; overflow-y: auto; border: 1px solid #edf2f8; border-radius: 9px; }
.ops-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
.ops-table th {
  position: sticky; top: 0; z-index: 1; background: #f8fafd; color: #64748b;
  font-weight: 600; text-align: left; padding: 8px 10px; border-bottom: 1px solid #e6edf7; white-space: nowrap;
}
.ops-table td {
  padding: 7px 10px; border-bottom: 1px solid #f1f5f9; color: #334155; font-variant-numeric: tabular-nums;
}
.ops-table tbody tr:last-child td { border-bottom: 0; }
.ops-table th.num, .ops-table td.num { text-align: right; white-space: nowrap; }
.name-cell strong { color: #0f172a; font-weight: 600; }
.muted { color: #64748b; font-size: 11.5px; }
.rate-cell { display: flex; align-items: center; gap: 7px; min-width: 110px; }
.mini-bar { flex: 1; max-width: 64px; height: 6px; border-radius: 999px; background: #e2e8f0; overflow: hidden; }
.mini-fill { height: 100%; border-radius: 999px; background: #2563eb; }
.rate-num { color: #0f172a; font-weight: 600; font-size: 12px; }
.empty-box { min-height: 120px; display: grid; place-items: center; color: #94a3b8; font-size: 12.5px; }
.footnote { margin: 0; color: #64748b; font-size: 11.5px; line-height: 1.4; }
</style>
