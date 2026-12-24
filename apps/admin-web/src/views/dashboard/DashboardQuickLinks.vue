<template>
  <n-card class="panel-card quick-links-card" :bordered="false">
    <div class="quick-bar">
      <div class="quick-head">
        <span class="panel-title">{{ t('dash.quick.title') }}</span>
        <n-popover trigger="click" placement="bottom-end">
          <template #trigger>
            <button type="button" class="customize-btn">{{ t('dash.quick.customize') }}</button>
          </template>
          <div class="customize-pop">
            <div class="customize-top">
              <span>{{ t('dash.quick.customizeHint') }}</span>
              <button type="button" class="reset-link" @click="resetSelection">{{ t('dash.quick.reset') }}</button>
            </div>
            <div class="customize-options">
              <label v-for="item in allActions" :key="item.id" class="customize-opt">
                <input
                  type="checkbox"
                  :checked="selectedIds.includes(item.id)"
                  :disabled="!selectedIds.includes(item.id) && selectedIds.length >= 8"
                  @change="toggleAction(item.id)"
                />
                <span>{{ item.label }}</span>
              </label>
            </div>
          </div>
        </n-popover>
      </div>

      <div class="quick-grid">
        <button
          v-for="item in visibleActions"
          :key="item.id"
          type="button"
          class="quick-pill"
          @click="$emit('navigate', item.route)"
        >
          <span class="quick-icon" :class="`tone-${item.tone}`" v-html="item.icon" aria-hidden="true" />
          <span class="quick-label">{{ item.label }}</span>
        </button>
      </div>
    </div>
  </n-card>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { t } from '@/composables/i18n';

defineEmits<{ navigate: [route: string] }>();

const STORAGE_KEY = 'movo.admin.dashboard.quickLinks.v1';
const DEFAULT_IDS = [
  'uploadDoc',
  'configModel',
  'installSkill',
  'installPlugin',
  'addTool',
  'addUser',
  'capAnalytics',
  'execLogs',
];

function readSaved(): string[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [...DEFAULT_IDS];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.filter((x): x is string => typeof x === 'string').slice(0, 8);
    }
  } catch {
    // Fall back to default quick link order when localStorage is unavailable.
  }
  return [...DEFAULT_IDS];
}

const selectedIds = ref<string[]>(readSaved());

const allActions = computed(() => [
  {
    id: 'uploadDoc',
    label: t('dash.quick.uploadDoc'),
    route: '/knowledge/documents',
    tone: 'blue',
    icon: '<svg viewBox="0 0 24 24" fill="none"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M12 18v-6"/><path d="m9 15 3-3 3 3"/></svg>',
  },
  {
    id: 'configModel',
    label: t('dash.quick.configModel'),
    route: '/models',
    tone: 'indigo',
    icon: '<svg viewBox="0 0 24 24" fill="none"><path d="M12 3 4 7l8 4 8-4-8-4Z"/><path d="m4 12 8 4 8-4"/><path d="m4 17 8 4 8-4"/></svg>',
  },
  {
    id: 'installSkill',
    label: t('dash.quick.installSkill'),
    route: '/skills',
    tone: 'violet',
    icon: '<svg viewBox="0 0 24 24" fill="none"><path d="m13 2-2 8h6l-4 12 1-8H8l5-12Z"/></svg>',
  },
  {
    id: 'installPlugin',
    label: t('dash.quick.installPlugin'),
    route: '/dsh-plugins',
    tone: 'cyan',
    icon: '<svg viewBox="0 0 24 24" fill="none"><path d="M12 2v4"/><path d="M7 6h10v5a5 5 0 0 1-10 0V6Z"/><path d="M12 16v6"/></svg>',
  },
  {
    id: 'addTool',
    label: t('dash.quick.addTool'),
    route: '/tools/new',
    tone: 'emerald',
    icon: '<svg viewBox="0 0 24 24" fill="none"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>',
  },
  {
    id: 'addUser',
    label: t('dash.quick.addUser'),
    route: '/organizations/users',
    tone: 'teal',
    icon: '<svg viewBox="0 0 24 24" fill="none"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6"/><path d="M22 11h-6"/></svg>',
  },
  {
    id: 'capAnalytics',
    label: t('dash.quick.capAnalytics'),
    route: '/capability-stats',
    tone: 'amber',
    icon: '<svg viewBox="0 0 24 24" fill="none"><path d="M3 3v18h18"/><path d="m7 14 4-4 3 3 5-6"/></svg>',
  },
  {
    id: 'execLogs',
    label: t('dash.quick.execLogs'),
    route: '/token-stats',
    tone: 'slate',
    icon: '<svg viewBox="0 0 24 24" fill="none"><path d="M8 6h13"/><path d="M8 12h13"/><path d="M8 18h13"/><path d="M3 6h.01"/><path d="M3 12h.01"/><path d="M3 18h.01"/></svg>',
  },
  {
    id: 'sysStatus',
    label: t('dash.quick.sysStatus'),
    route: '/system/status',
    tone: 'emerald',
    icon: '<svg viewBox="0 0 24 24" fill="none"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>',
  },
]);

const visibleActions = computed(() => {
  const map = new Map(allActions.value.map((a) => [a.id, a]));
  return selectedIds.value.map((id) => map.get(id)).filter((a): a is NonNullable<typeof a> => Boolean(a));
});

function persist(next: string[]) {
  selectedIds.value = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage write errors in restricted browsing modes.
  }
}

function toggleAction(id: string) {
  if (selectedIds.value.includes(id)) {
    if (selectedIds.value.length <= 1) return;
    persist(selectedIds.value.filter((item) => item !== id));
    return;
  }
  if (selectedIds.value.length >= 8) return;
  persist([...selectedIds.value, id]);
}

function resetSelection() {
  persist([...DEFAULT_IDS]);
}
</script>

<style scoped>
.panel-card {
  border-radius: 12px;
  border: 1px solid #dfe7f3;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04);
}
.panel-card :deep(.n-card__content) {
  padding: 11px 16px 12px;
}
.quick-bar {
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.quick-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.panel-title {
  color: #0f172a;
  font-size: 14px;
  font-weight: 700;
}
.customize-btn, .reset-link {
  border: 0;
  background: transparent;
  color: #2563eb;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  padding: 2px 4px;
}
.quick-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}
.quick-pill {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 9px;
  border: 1px solid #e6edf7;
  background: #fafcff;
  cursor: pointer;
  text-align: left;
  transition: border-color 0.16s ease, background 0.16s ease, transform 0.16s ease;
}
.quick-pill:hover {
  border-color: #bfd2f8;
  background: #f2f7ff;
  transform: translateY(-1px);
}
.quick-icon {
  width: 26px;
  height: 26px;
  border-radius: 7px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
}
.quick-icon :deep(svg) {
  width: 14px;
  height: 14px;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.tone-blue { background: #eef4ff; color: #2563eb; }
.tone-indigo { background: #eef2ff; color: #4f46e5; }
.tone-violet { background: #f5f3ff; color: #7c3aed; }
.tone-cyan { background: #ecfeff; color: #0891b2; }
.tone-emerald { background: #ecfdf5; color: #059669; }
.tone-teal { background: #f0fdfa; color: #0d9488; }
.tone-amber { background: #fffbeb; color: #d97706; }
.tone-slate { background: #f1f5f9; color: #475569; }
.quick-label {
  color: #1e293b;
  font-size: 12.5px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.customize-pop {
  width: 256px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.customize-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11.5px;
  color: #64748b;
}
.customize-options {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.customize-opt {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 12.5px;
  color: #1e293b;
  cursor: pointer;
}

@media (max-width: 1100px) {
  .quick-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
