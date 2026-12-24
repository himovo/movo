<template>
  <n-modal
    :show="open"
    preset="card"
    :title="t('connectors.identities.modalTitle', { name: userName })"
    style="width: 660px"
    @update:show="handleVisibleChange"
  >
    <n-spin class="admin-dialog-spin" :show="loading">
      <n-empty v-if="!loading && !items.length" :description="t('connectors.identities.empty')" class="empty-block" />
      <div v-else class="identity-rows">
        <div v-for="item in items" :key="item.id" class="identity-row">
          <div class="identity-main">
            <n-space :size="6" align="center">
              <n-tag size="small" type="info" :bordered="false">
                {{ item.connectorName || providerText(item.provider) }}
              </n-tag>
              <code class="uid-code">{{ item.providerUserId }}</code>
              <span v-if="item.externalName" class="ext-name">({{ item.externalName }})</span>
            </n-space>
            <div v-if="item.lastSyncAt" class="sync-meta">
              {{ formatAdminDateTime(item.lastSyncAt, '-') }}
            </div>
          </div>
          <n-button size="tiny" type="error" secondary @click="handleUnbind(item.id)">
            {{ t('connectors.identities.unbind') }}
          </n-button>
        </div>
      </div>

      <div class="bind-form">
        <div class="bind-grid">
          <n-select v-model:value="form.provider" :options="providerOptions" :placeholder="t('connectors.identities.provider')" />
          <n-select
            v-model:value="form.connectorId"
            :options="connectorOptions"
            clearable
            :placeholder="t('connectors.identities.connector')"
          />
          <n-input v-model:value="form.providerUserId" :placeholder="t('connectors.identities.externalUid')" />
          <n-input v-model:value="form.unionId" :placeholder="t('connectors.identities.unionId')" />
        </div>
        <div class="bind-submit">
          <n-button size="small" type="primary" :loading="submitting" :disabled="!form.providerUserId.trim()" @click="handleAdd">
            {{ t('connectors.identities.addBinding') }}
          </n-button>
        </div>
      </div>
    </n-spin>
  </n-modal>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { NButton, NEmpty, NInput, NModal, NSelect, NSpace, NSpin, NTag, useMessage } from 'naive-ui';
import { fetchConnectors, type ConnectorItem } from '@/api/connectors';
import { addUserIdentity, deleteUserIdentity, fetchUserIdentities, type UserIdentity } from '@/api/directory';
import { formatAdminDateTime } from '@/composables/adminTimezone';
import { t } from '@/composables/i18n';

const props = defineProps<{
  open: boolean;
  userId: string;
  userName: string;
}>();

const emit = defineEmits<{
  (event: 'close'): void;
  (event: 'changed'): void;
}>();

const message = useMessage();
const loading = ref(false);
const submitting = ref(false);
const items = ref<UserIdentity[]>([]);
const connectors = ref<ConnectorItem[]>([]);

const form = reactive({
  provider: 'feishu',
  connectorId: '',
  providerUserId: '',
  unionId: '',
});

const providerOptions = computed(() => {
  const base = [
    { label: t('legacy.lark'), value: 'feishu' },
    { label: t('legacy.dingtalk'), value: 'dingtalk' },
    { label: t('legacy.wecom'), value: 'wecom' },
  ];
  const seen = new Set(base.map((item) => item.value));
  for (const conn of connectors.value) {
    if (!seen.has(conn.provider)) {
      seen.add(conn.provider);
      base.push({ label: conn.provider.toUpperCase(), value: conn.provider });
    }
  }
  return base;
});

const connectorOptions = computed(() =>
  connectors.value
    .filter((c) => !form.provider || c.provider === form.provider)
    .map((c) => ({ label: c.name, value: c.id })),
);

function providerText(provider: string) {
  if (provider === 'feishu') return t('legacy.lark');
  if (provider === 'dingtalk') return t('legacy.dingtalk');
  if (provider === 'wecom') return t('legacy.wecom');
  if (provider === 'oidc') return 'OIDC';
  if (provider === 'saml') return 'SAML 2.0';
  if (provider === 'ldap') return 'LDAP / AD';
  if (provider === 'cas') return 'CAS';
  if (provider === 'scim') return 'SCIM 2.0';
  return provider.toUpperCase();
}

function handleVisibleChange(val: boolean) {
  if (!val) emit('close');
}

async function load() {
  if (!props.userId) return;
  loading.value = true;
  try {
    const [rows, conns] = await Promise.all([
      fetchUserIdentities(props.userId),
      fetchConnectors().catch(() => [] as ConnectorItem[]),
    ]);
    items.value = rows;
    connectors.value = conns;
  } finally {
    loading.value = false;
  }
}

watch(
  () => [props.open, props.userId] as const,
  ([visible]) => {
    if (visible) {
      form.providerUserId = '';
      form.unionId = '';
      void load();
    }
  },
);

async function handleAdd() {
  if (!form.providerUserId.trim()) return;
  submitting.value = true;
  try {
    const matchedConn = connectors.value.find((c) => c.id === form.connectorId);
    await addUserIdentity(props.userId, {
      provider: form.provider,
      connectorId: form.connectorId || '',
      connectorName: matchedConn?.name || '',
      providerUserId: form.providerUserId.trim(),
      unionId: form.unionId.trim(),
      corpId: '',
      tenantKey: '',
      isPrimary: items.value.length === 0,
      bindStatus: 'bound',
    });
    form.providerUserId = '';
    form.unionId = '';
    message.success(t('connectors.identities.boundAdded'));
    await load();
    emit('changed');
  } catch (err: any) {
    message.error(err?.response?.data?.detail || err?.message || t('legacy.request_failed'));
  } finally {
    submitting.value = false;
  }
}

async function handleUnbind(id: string) {
  await deleteUserIdentity(id);
  message.success(t('connectors.identities.unbound'));
  await load();
  emit('changed');
}
</script>

<style scoped>
.empty-block { padding: 18px 0; }
.identity-rows { display: flex; flex-direction: column; gap: 8px; margin-bottom: 16px; }
.identity-row {
  display: flex; align-items: center; justify-content: space-between;
  padding: 10px 12px; border: 1px solid #e2e8f0; border-radius: 10px; background: #f8fafc;
}
.uid-code { font-size: 12px; padding: 2px 6px; background: #ffffff; border: 1px solid #cbd5e1; border-radius: 4px; }
.ext-name { font-size: 12.5px; color: #475569; }
.sync-meta { margin-top: 4px; font-size: 11.5px; color: #94a3b8; }
.bind-form { padding-top: 14px; border-top: 1px solid #e2e8f0; }
.bind-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.bind-submit { margin-top: 10px; display: flex; justify-content: flex-end; }
</style>
