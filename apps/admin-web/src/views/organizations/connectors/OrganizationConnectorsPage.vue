<template>
  <div class="connectors-page">
    <ConnectorOverview :connectors="collaborationConnectors" />

    <n-card class="list-card" :bordered="false" size="large">
      <div class="filter-row">
        <div class="filter-toolbar">
          <div class="filter-left">
            <n-input
              v-model:value="keyword"
              clearable
              :placeholder="t('connectors.searchPlaceholder')"
              class="keyword-input"
            />
          </div>

          <n-space :size="10" class="filter-right">
            <n-button secondary :loading="loading" @click="loadAll">
              <template #icon>
                <svg viewBox="0 0 24 24">
                  <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16M16 16h5v5" />
                </svg>
              </template>
              {{ t('connectors.actions.refresh') }}
            </n-button>
            <n-button
              v-if="collaborationConnectors.length > 0"
              type="primary"
              strong
              @click="openAddCatalog"
            >
              <template #icon>
                <svg viewBox="0 0 24 24"><path d="M5 12h14M12 5v14" /></svg>
              </template>
              {{ t('connectors.actions.add') }}
            </n-button>
          </n-space>
        </div>
      </div>

      <div class="list-body">
        <n-spin class="admin-state-spin" :show="loading">
          <div v-if="filteredInstances.length || unconfiguredDefinitions.length" class="connector-grid">
            <ConnectorInstanceCard
              v-for="item in filteredInstances"
              :key="item.id"
              :item="item"
              :provider-title="providerLabel(item.provider)"
              :syncing="syncingId === item.id"
              @configure="openEdit"
              @sync="handleSyncNow"
              @history="openHistory"
              @guide="openGuide"
              @delete="confirmRemove"
            />
            <ConnectorPlatformCard
              v-for="def in unconfiguredDefinitions"
              :key="`def-${def.provider}`"
              :definition="def"
              @configure="selectCatalogProvider"
              @guide="openGuide"
            />
          </div>
          <n-empty v-else-if="!loading" :description="t('legacy.no_data')" />
        </n-spin>
      </div>
    </n-card>

    <n-modal v-model:show="catalogVisible" preset="card" :title="t('connectors.catalog.title')" style="width: 600px">
      <div class="catalog-list">
        <div
          v-for="def in collaborationCatalog"
          :key="def.provider"
          class="catalog-item"
          tabindex="0"
          role="button"
          @click="selectCatalogProvider(def)"
          @keydown.enter.prevent="selectCatalogProvider(def)"
        >
          <ProviderIcon :provider="def.provider" />
          <div class="catalog-info">
            <div class="catalog-title">{{ tr(def.titleKey) }}</div>
            <div class="catalog-desc">{{ tr(def.descriptionKey) }}</div>
          </div>
        </div>
      </div>
    </n-modal>

    <ConnectorDrawer
      v-model:show="drawerVisible"
      :definition="activeDefinition"
      :editing="editingItem"
      :department-options="departmentOptions"
      :role-options="roleOptions"
      @guide="openGuide"
      @saved="loadAll"
    />

    <ConnectorSyncHistoryModal
      v-model:show="historyVisible"
      :connector-id="historyConnectorId"
    />

    <ConnectorGuideModal
      v-model:show="guideVisible"
      :provider="guideProvider"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import {
  NButton, NCard, NInput, NModal, NSpace, NSpin,
  useDialog, useMessage, type SelectOption,
} from 'naive-ui';
import {
  deleteConnector, fetchConnectorCatalog, fetchConnectors, triggerConnectorSync,
  type ConnectorDefinition, type ConnectorItem,
} from '@/api/connectors';
import { fetchDepartmentTree, type DepartmentNode } from '@/api/directory';
import { listPositionRoles, type PositionRole } from '@/api/positionRoles';
import { t } from '@/composables/i18n';
import type { MessageKey } from '@/locales/messages';
import ConnectorOverview from './ConnectorOverview.vue';
import ConnectorInstanceCard from './ConnectorInstanceCard.vue';
import ConnectorPlatformCard from './ConnectorPlatformCard.vue';
import ProviderIcon from './ProviderIcon.vue';
import ConnectorDrawer from './ConnectorDrawer.vue';
import ConnectorGuideModal from './ConnectorGuideModal.vue';
import ConnectorSyncHistoryModal from './ConnectorSyncHistoryModal.vue';

const message = useMessage();
const dialog = useDialog();

const keyword = ref('');
const loading = ref(false);
const syncingId = ref('');
const catalog = ref<ConnectorDefinition[]>([]);
const connectors = ref<ConnectorItem[]>([]);
const departmentOptions = ref<SelectOption[]>([]);
const roleOptions = ref<SelectOption[]>([]);

const catalogVisible = ref(false);
const drawerVisible = ref(false);
const activeDefinition = ref<ConnectorDefinition | null>(null);
const editingItem = ref<ConnectorItem | null>(null);

const historyVisible = ref(false);
const historyConnectorId = ref('');
const guideVisible = ref(false);
const guideProvider = ref('feishu');

const collaborationCatalog = computed(() =>
  catalog.value.filter((item) => item.category === 'collaboration'),
);

const collaborationProviderSet = computed(
  () => new Set(collaborationCatalog.value.map((item) => item.provider)),
);

const collaborationConnectors = computed(() =>
  connectors.value.filter((item) => collaborationProviderSet.value.has(item.provider)),
);

const filteredInstances = computed(() => {
  const q = keyword.value.trim().toLowerCase();
  if (!q) return collaborationConnectors.value;
  return collaborationConnectors.value.filter((item) => {
    const extId = String(
      item.config?.app_id || item.config?.client_id || item.config?.corp_id || '',
    ).toLowerCase();
    return item.name.toLowerCase().includes(q) || item.provider.toLowerCase().includes(q) || extId.includes(q);
  });
});

const unconfiguredDefinitions = computed(() => {
  const configured = new Set(collaborationConnectors.value.map((item) => item.provider));
  const q = keyword.value.trim().toLowerCase();
  return collaborationCatalog.value.filter((def) => {
    if (configured.has(def.provider)) return false;
    if (!q) return true;
    return (
      def.provider.toLowerCase().includes(q) ||
      tr(def.titleKey).toLowerCase().includes(q) ||
      tr(def.descriptionKey).toLowerCase().includes(q)
    );
  });
});

function tr(key: string) {
  return t(key as MessageKey);
}

function providerLabel(provider: string) {
  const found = catalog.value.find((d) => d.provider === provider);
  return found ? tr(found.titleKey) : provider;
}

function flattenDepts(nodes: DepartmentNode[], prefix = ''): SelectOption[] {
  const out: SelectOption[] = [];
  for (const n of nodes) {
    const label = prefix ? `${prefix} / ${n.name}` : n.name;
    out.push({ label, value: n.id });
    if (n.children?.length) out.push(...flattenDepts(n.children, label));
  }
  return out;
}

async function loadAll() {
  loading.value = true;
  try {
    const [defs, list, depts, roles] = await Promise.all([
      fetchConnectorCatalog(),
      fetchConnectors(),
      fetchDepartmentTree(),
      listPositionRoles(),
    ]);
    catalog.value = defs;
    connectors.value = list;
    departmentOptions.value = flattenDepts(depts);
    roleOptions.value = roles
      .filter((r: PositionRole) => r.status === 'active')
      .map((r: PositionRole) => ({ label: r.name, value: r.id }));
  } finally {
    loading.value = false;
  }
}

function openAddCatalog() {
  if (collaborationCatalog.value.length === 1) {
    selectCatalogProvider(collaborationCatalog.value[0]);
    return;
  }
  catalogVisible.value = true;
}

function selectCatalogProvider(def: ConnectorDefinition) {
  catalogVisible.value = false;
  editingItem.value = null;
  activeDefinition.value = def;
  drawerVisible.value = true;
}

function openEdit(item: ConnectorItem) {
  const def = catalog.value.find((d) => d.provider === item.provider) || null;
  activeDefinition.value = def;
  editingItem.value = item;
  drawerVisible.value = true;
}

function openHistory(item: ConnectorItem) {
  historyConnectorId.value = item.id;
  historyVisible.value = true;
}

function openGuide(provider: string) {
  guideProvider.value = provider;
  guideVisible.value = true;
}

async function handleSyncNow(item: ConnectorItem) {
  syncingId.value = item.id;
  try {
    await triggerConnectorSync(item.id);
    message.success(t('connectors.messages.syncDone'));
    await loadAll();
  } catch (err: any) {
    message.error(err?.response?.data?.detail || err?.message || t('legacy.request_failed'));
  } finally {
    syncingId.value = '';
  }
}

function confirmRemove(item: ConnectorItem) {
  dialog.warning({
    title: t('legacy.confirm_action'),
    content: t('connectors.messages.deleteConfirm', { name: item.name }),
    positiveText: t('legacy.confirm'),
    negativeText: t('legacy.cancel'),
    onPositiveClick: async () => {
      await deleteConnector(item.id);
      message.success(t('connectors.messages.deleted'));
      await loadAll();
    },
  });
}

onMounted(loadAll);
</script>

<style scoped>
.connectors-page {
  height: calc(100vh - 92px);
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.list-card {
  width: calc(100% - 24px);
  margin: 0 12px 12px;
  flex: 1;
  min-height: 0;
  overflow: hidden;
  border: 1px solid #e6ebf5;
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 6px 20px rgba(16, 38, 84, 0.05);
}
.list-card :deep(.n-card__content) {
  height: 100%;
  display: flex;
  flex-direction: column;
}
.filter-row {
  padding: 0 44px 12px;
  margin: 0 -44px 14px;
  border-bottom: 1px solid #edf1f7;
}
.filter-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  flex-wrap: wrap;
}
.filter-left {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
.keyword-input {
  width: 300px;
}
.filter-toolbar svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.list-body {
  flex: 1;
  min-height: 0;
  overflow: auto;
}
.connector-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(340px, 1fr));
  gap: 14px;
}
.catalog-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.catalog-item {
  display: flex;
  gap: 14px;
  padding: 14px;
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  cursor: pointer;
  transition: border-color 0.15s ease, background 0.15s ease;
}
.catalog-item:hover {
  border-color: #2d63ff;
  background: #f8faff;
}
.catalog-title {
  font-size: 15px;
  font-weight: 700;
  color: #17233d;
}
.catalog-desc {
  margin-top: 4px;
  font-size: 12.5px;
  color: #5f6f85;
  line-height: 1.5;
}
@media (max-width: 768px) {
  .filter-row {
    padding: 0 16px 12px;
    margin: 0 -16px 12px;
  }
  .keyword-input {
    width: min(280px, 100%);
  }
  .connector-grid {
    grid-template-columns: 1fr;
  }
}
</style>
