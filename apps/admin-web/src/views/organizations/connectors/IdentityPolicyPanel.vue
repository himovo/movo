<template>
  <div class="policy-panel">
    <h3 class="policy-heading">{{ t('connectors.policy.title') }}</h3>
    <n-form label-placement="top" class="policy-form">
      <n-form-item :label="t('connectors.policy.mergeOrder')">
        <div class="merge-section">
          <p class="merge-help">{{ t('connectors.policy.mergeOrderHelp') }}</p>
          <div class="merge-rows">
            <div v-for="(item, idx) in orderedKeys" :key="item.key" class="merge-row">
              <n-checkbox :checked="item.enabled" @update:checked="toggleKey(item.key, $event)">
                <span class="merge-label">{{ keyLabel(item.key) }}</span>
              </n-checkbox>
              <n-space :size="4">
                <n-button size="tiny" quaternary :disabled="idx === 0" @click="moveKey(idx, -1)">↑</n-button>
                <n-button size="tiny" quaternary :disabled="idx === orderedKeys.length - 1" @click="moveKey(idx, 1)">↓</n-button>
              </n-space>
            </div>
          </div>
        </div>
      </n-form-item>

      <n-space vertical :size="12" class="policy-switches">
        <n-checkbox v-model:checked="form.autoLinkOnMatch">
          {{ t('connectors.policy.autoLink') }}
        </n-checkbox>
        <n-checkbox v-model:checked="form.allowPasswordLogin">
          {{ t('connectors.policy.allowPassword') }}
        </n-checkbox>
        <n-checkbox v-model:checked="form.autoRedirectSso">
          {{ t('connectors.policy.autoRedirect') }}
        </n-checkbox>
      </n-space>

      <n-form-item v-if="form.autoRedirectSso" :label="t('connectors.policy.defaultConnector')" class="mt-item">
        <n-select
          v-model:value="form.defaultSsoConnectorId"
          :options="ssoConnectorOptions"
          clearable
          style="max-width: 420px"
        />
      </n-form-item>

      <n-form-item :label="t('connectors.policy.portalBaseUrl')" class="mt-item">
        <n-input
          v-model:value="form.portalBaseUrl"
          :placeholder="t('connectors.policy.portalBaseUrlPlaceholder')"
          clearable
          style="max-width: 560px"
        />
      </n-form-item>

      <div>
        <n-button type="primary" :loading="saving" @click="save">
          {{ t('connectors.actions.save') }}
        </n-button>
      </div>
    </n-form>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { NButton, NCheckbox, NForm, NFormItem, NInput, NSelect, NSpace, useMessage } from 'naive-ui';
import { updateIdentityPolicy, type ConnectorItem, type IdentityPolicy, type MergeMatchKey } from '@/api/connectors';
import { t } from '@/composables/i18n';

const ALL_KEYS: MergeMatchKey[] = ['employee_no', 'mobile', 'email', 'login_name'];

const props = defineProps<{
  policy: IdentityPolicy | null;
  connectors: ConnectorItem[];
}>();

const emit = defineEmits<{
  (event: 'saved', policy: IdentityPolicy): void;
}>();

const message = useMessage();
const saving = ref(false);

const orderedKeys = ref<Array<{ key: MergeMatchKey; enabled: boolean }>>(
  ALL_KEYS.map((key) => ({ key, enabled: key !== 'login_name' })),
);

const form = reactive({
  autoLinkOnMatch: true,
  allowPasswordLogin: true,
  autoRedirectSso: false,
  defaultSsoConnectorId: '',
  portalBaseUrl: '',
});

const ssoConnectorOptions = computed(() =>
  props.connectors
    .filter((item) => item.enabled && item.sso.enabled)
    .map((item) => ({ label: item.name, value: item.id })),
);

function keyLabel(key: MergeMatchKey) {
  if (key === 'employee_no') return t('connectors.policy.key.employee_no');
  if (key === 'mobile') return t('connectors.policy.key.mobile');
  if (key === 'email') return t('connectors.policy.key.email');
  return t('connectors.policy.key.login_name');
}

function toggleKey(target: MergeMatchKey, checked: boolean) {
  const row = orderedKeys.value.find((item) => item.key === target);
  if (row) row.enabled = checked;
}

function moveKey(index: number, delta: number) {
  const next = index + delta;
  if (next < 0 || next >= orderedKeys.value.length) return;
  const copy = [...orderedKeys.value];
  const [moved] = copy.splice(index, 1);
  copy.splice(next, 0, moved);
  orderedKeys.value = copy;
}

watch(
  () => props.policy,
  (val) => {
    if (!val) return;
    const active = val.mergeMatchOrder || [];
    const rest = ALL_KEYS.filter((k) => !active.includes(k));
    orderedKeys.value = [
      ...active.map((key) => ({ key, enabled: true })),
      ...rest.map((key) => ({ key, enabled: false })),
    ];
    form.autoLinkOnMatch = val.autoLinkOnMatch;
    form.allowPasswordLogin = val.allowPasswordLogin;
    form.autoRedirectSso = val.autoRedirectSso;
    form.defaultSsoConnectorId = val.defaultSsoConnectorId;
    form.portalBaseUrl = val.portalBaseUrl;
  },
  { immediate: true },
);

async function save() {
  saving.value = true;
  try {
    const mergeMatchOrder = orderedKeys.value.filter((item) => item.enabled).map((item) => item.key);
    const updated = await updateIdentityPolicy({
      mergeMatchOrder,
      autoLinkOnMatch: form.autoLinkOnMatch,
      allowPasswordLogin: form.allowPasswordLogin,
      autoRedirectSso: form.autoRedirectSso,
      defaultSsoConnectorId: form.defaultSsoConnectorId || '',
      portalBaseUrl: form.portalBaseUrl.trim(),
    });
    message.success(t('connectors.messages.policySaved'));
    emit('saved', updated);
  } finally {
    saving.value = false;
  }
}
</script>

<style scoped>
.policy-panel {
  padding: 4px 2px 16px;
  max-width: 720px;
}
.policy-heading {
  margin: 0 0 14px;
  font-size: 15px;
  font-weight: 700;
  color: #17233d;
}
.merge-section {
  width: 100%;
  max-width: 560px;
}
.merge-help {
  margin: 0 0 10px;
  font-size: 12.5px;
  color: #64748b;
  line-height: 1.5;
}
.merge-rows {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.merge-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 12px;
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  background: #f8fafc;
}
.merge-label {
  font-size: 13.5px;
  color: #1e293b;
}
.policy-switches {
  margin-bottom: 14px;
}
.mt-item {
  margin-top: 8px;
}
</style>
