<template>
  <n-drawer :show="show" :width="640" placement="right" @update:show="emit('update:show', $event)">
    <n-drawer-content :title="drawerTitle" closable>
      <n-form v-if="definition" label-placement="top" class="drawer-form" autocomplete="off">
        <div class="provider-banner">
          <div class="provider-banner-left">
            <ProviderIcon :provider="definition.provider" />
            <div>
              <div class="provider-banner-name">{{ tr(definition.titleKey) }}</div>
              <div class="provider-banner-desc">{{ tr(definition.descriptionKey) }}</div>
            </div>
          </div>
          <div class="provider-banner-switch">
            <n-button size="tiny" secondary @click="emit('guide', definition.provider)">
              {{ t('connectors.actions.guide') }}
            </n-button>
            <span>{{ t('connectors.drawer.instanceEnabled') }}</span>
            <n-switch v-model:value="form.enabled" />
          </div>
        </div>

        <section class="cfg-block">
          <div class="block-header">
            <h4>{{ t('connectors.drawer.sectionCredentials') }}</h4>
            <n-button size="small" secondary :loading="testing" @click="runTest">
              {{ t('connectors.actions.testConnection') }}
            </n-button>
          </div>

          <div v-if="definition.category === 'iam'">
            <n-form-item :label="t('connectors.drawer.instanceName')" required>
              <n-input
                v-model:value="form.name"
                :placeholder="t('connectors.drawer.instanceNamePlaceholder')"
                :input-props="noAutofillProps('connector-instance-name')"
              />
            </n-form-item>
          </div>

          <div v-for="field in visibleFields" :key="field.key">
            <n-form-item :label="tr(field.labelKey)" :required="field.required">
              <n-select
                v-if="field.fieldType === 'select'"
                :value="String(form.config[field.key] ?? field.default ?? '')"
                :options="field.options.map((o) => ({ label: tr(o.labelKey), value: o.value }))"
                @update:value="form.config[field.key] = $event"
              />
              <n-switch
                v-else-if="field.fieldType === 'boolean'"
                :value="Boolean(form.config[field.key] ?? field.default)"
                @update:value="form.config[field.key] = $event"
              />
              <n-input-number
                v-else-if="field.fieldType === 'number'"
                :value="Number(form.config[field.key] ?? field.default ?? 0)"
                style="width: 100%"
                @update:value="form.config[field.key] = $event ?? 0"
              />
              <n-input
                v-else-if="field.fieldType === 'secret'"
                v-model:value="form.secrets[field.key]"
                type="password"
                show-password-on="click"
                :readonly="!unlockedSecrets[field.key]"
                :placeholder="secretPlaceholder(field)"
                :input-props="noAutofillProps(`connector-secret-${field.key}`, true)"
                @mousedown="unlockedSecrets[field.key] = true"
                @focus="unlockedSecrets[field.key] = true"
              />
              <n-input
                v-else
                :value="String(form.config[field.key] ?? '')"
                :placeholder="field.placeholderKey ? tr(field.placeholderKey) : ''"
                :input-props="noAutofillProps(`connector-cfg-${field.key}`)"
                @update:value="form.config[field.key] = $event"
              />
              <template v-if="field.helpKey" #feedback>{{ tr(field.helpKey) }}</template>
            </n-form-item>
          </div>

          <n-alert v-if="testResult" :type="testResult.ok ? 'success' : 'error'" class="test-alert">
            <template #header>{{ testResult.ok ? t('connectors.test.ok') : t('connectors.test.failed') }}</template>
            <div v-if="testResult.ok" class="test-details">
              <div v-if="testResult.details.message">{{ String(testResult.details.message) }}</div>
              <div v-if="hasCap('bot')">
                {{
                  testResult.details.botAvailable
                    ? t('connectors.test.botReady', { name: String(testResult.details.botName || 'Bot') })
                    : t('connectors.test.botUnavailable')
                }}
              </div>
              <div v-if="hasCap('directory') && testResult.details.contactAvailable !== undefined">
                {{
                  testResult.details.contactAvailable
                    ? t('connectors.test.contactReady')
                    : t('connectors.test.contactUnavailable')
                }}
              </div>
            </div>
            <div v-else>{{ String(testResult.details.message || testResult.summaryCode) }}</div>
          </n-alert>

          <div v-if="editing && urlRows.length" class="urls-box">
            <div v-for="row in urlRows" :key="row.label" class="url-row">
              <span class="url-label">{{ row.label }}</span>
              <div class="url-copy">
                <code>{{ row.value }}</code>
                <n-button size="tiny" @click="copyText(row.value)">{{ t('connectors.actions.copy') }}</n-button>
              </div>
            </div>
          </div>
          <p v-else-if="!editing && definition.provider !== 'ldap'" class="url-hint">{{ t('connectors.urls.saveFirstHint') }}</p>
        </section>

        <section v-if="hasCap('sso')" class="cfg-block">
          <div class="block-header">
            <h4>{{ t('connectors.drawer.sectionSso') }}</h4>
            <n-switch v-model:value="form.sso.enabled" />
          </div>
          <n-space v-if="form.sso.enabled" vertical :size="10">
            <n-checkbox v-if="definition.category === 'collaboration'" v-model:checked="form.sso.workbenchAutoLogin">
              {{ t('connectors.sso.workbenchAuto') }}
            </n-checkbox>
            <n-checkbox v-model:checked="form.sso.showOnLoginPage">{{ t('connectors.sso.showOnLogin') }}</n-checkbox>
            <p v-if="hasCap('directory') && form.directory.enabled" class="sso-sync-hint">
              {{ t('connectors.sso.directorySyncedHint') }}
            </p>
            <template v-else>
              <n-checkbox v-model:checked="form.sso.autoProvision">{{ t('connectors.sso.autoProvision') }}</n-checkbox>
              <n-checkbox v-model:checked="form.sso.syncProfileOnLogin">{{ t('connectors.sso.syncProfile') }}</n-checkbox>
              <n-form-item :label="t('connectors.sso.defaultDept')" class="compact-item">
                <n-select v-model:value="form.sso.defaultDepartmentId" :options="departmentOptions" clearable />
              </n-form-item>
              <n-form-item :label="t('connectors.sso.defaultRoles')" class="compact-item">
                <n-select v-model:value="form.sso.defaultRoleIds" :options="roleOptions" multiple clearable />
              </n-form-item>
            </template>
          </n-space>
        </section>

        <section v-if="hasCap('directory')" class="cfg-block">
          <div class="block-header">
            <h4>{{ t('connectors.drawer.sectionDirectory') }}</h4>
            <n-switch v-model:value="form.directory.enabled" />
          </div>
          <n-space v-if="form.directory.enabled" vertical :size="10">
            <n-form-item :label="t('connectors.directory.rootDept')" class="compact-item">
              <n-input
                v-model:value="form.directory.rootExternalDeptId"
                :placeholder="t('connectors.directory.rootDeptPlaceholder')"
                :input-props="noAutofillProps('connector-root-dept')"
              />
            </n-form-item>
            <n-form-item :label="t('connectors.directory.interval')" class="compact-item">
              <n-input-number v-model:value="form.directory.syncIntervalMinutes" :min="0" :max="1440" style="width: 100%" />
            </n-form-item>
            <n-checkbox v-model:checked="form.directory.deactivateMissingUsers">{{ t('connectors.directory.deactivateMissing') }}</n-checkbox>
            <n-checkbox v-model:checked="form.directory.syncDepartmentLeaders">{{ t('connectors.directory.syncLeaders') }}</n-checkbox>
            <n-form-item :label="t('connectors.directory.defaultRoles')" class="compact-item">
              <n-select v-model:value="form.directory.defaultRoleIds" :options="roleOptions" multiple clearable />
            </n-form-item>
          </n-space>
        </section>

        <section v-if="hasCap('bot')" class="cfg-block">
          <div class="block-header">
            <h4>{{ t('connectors.drawer.sectionBot') }}</h4>
            <n-switch v-model:value="form.bot.enabled" />
          </div>
          <n-space v-if="form.bot.enabled" vertical :size="10">
            <n-form-item :label="t('connectors.bot.transport')" class="compact-item">
              <n-select
                v-model:value="form.bot.transportMode"
                :options="[
                  { label: t('connectors.bot.transportWs'), value: 'websocket' },
                  { label: t('connectors.bot.transportWebhook'), value: 'webhook' },
                ]"
              />
            </n-form-item>
            <n-checkbox v-model:checked="form.bot.streamingCard">{{ t('connectors.bot.streamingCard') }}</n-checkbox>
            <n-checkbox v-model:checked="form.bot.openInMovoButton">{{ t('connectors.bot.openInMovo') }}</n-checkbox>
            <n-checkbox v-model:checked="form.bot.knowledgeQaEnabled">{{ t('connectors.bot.knowledgeQa') }}</n-checkbox>
            <div class="two-col">
              <n-form-item :label="t('connectors.bot.groupReplyMode')" class="compact-item">
                <n-select
                  v-model:value="form.bot.groupReplyMode"
                  :options="[
                    { label: t('connectors.bot.groupMentionOnly'), value: 'mention_only' },
                    { label: t('connectors.bot.groupAll'), value: 'all' },
                  ]"
                />
              </n-form-item>
              <n-form-item :label="t('connectors.bot.groupScope')" class="compact-item">
                <n-select
                  v-model:value="form.bot.groupSessionScope"
                  :options="groupScopeOptions"
                />
              </n-form-item>
            </div>
          </n-space>
        </section>
      </n-form>

      <template #footer>
        <n-space justify="end">
          <n-button @click="emit('update:show', false)">{{ t('legacy.cancel') }}</n-button>
          <n-button type="primary" :loading="saving" @click="submit">{{ t('connectors.actions.save') }}</n-button>
        </n-space>
      </template>
    </n-drawer-content>
  </n-drawer>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch, type InputHTMLAttributes } from 'vue';
import {
  NAlert, NButton, NCheckbox, NDrawer, NDrawerContent, NForm, NFormItem,
  NInput, NInputNumber, NSelect, NSpace, NSwitch, useMessage, type SelectOption,
} from 'naive-ui';
import {
  createConnector, testDraftConnector, testSavedConnector, updateConnector,
  type ConnectionTestResponse, type ConnectorCapability, type ConnectorDefinition,
  type ConnectorFieldSchema, type ConnectorItem,
} from '@/api/connectors';
import { t } from '@/composables/i18n';
import type { MessageKey } from '@/locales/messages';
import ProviderIcon from './ProviderIcon.vue';

const props = defineProps<{
  show: boolean;
  definition: ConnectorDefinition | null;
  editing: ConnectorItem | null;
  departmentOptions: SelectOption[];
  roleOptions: SelectOption[];
}>();

const emit = defineEmits<{
  (event: 'update:show', value: boolean): void;
  (event: 'saved', item: ConnectorItem): void;
  (event: 'guide', provider: string): void;
}>();

const message = useMessage();
const saving = ref(false);
const testing = ref(false);
const testResult = ref<ConnectionTestResponse | null>(null);
const unlockedSecrets = reactive<Record<string, boolean>>({});

const form = reactive({
  name: '',
  enabled: true,
  config: {} as Record<string, unknown>,
  secrets: {} as Record<string, string>,
  sso: {
    enabled: true, workbenchAutoLogin: true, showOnLoginPage: true,
    autoProvision: true, syncProfileOnLogin: true, defaultDepartmentId: '',
    defaultRoleIds: [] as string[], primaryRoleId: '',
  },
  directory: {
    enabled: false, rootExternalDeptId: '0', syncIntervalMinutes: 0,
    deactivateMissingUsers: true, syncDepartmentLeaders: true,
    defaultRoleIds: [] as string[], primaryRoleId: '',
  },
  bot: {
    enabled: false, transportMode: 'websocket' as 'websocket' | 'webhook',
    streamingCard: true, openInMovoButton: true,
    groupReplyMode: 'mention_only' as 'mention_only' | 'all',
    groupSessionScope: 'thread' as 'thread' | 'chat' | 'per_message',
    knowledgeQaEnabled: false,
  },
});

const WEBHOOK_ONLY_FIELDS = new Set(['verification_token', 'encrypt_key']);

const drawerTitle = computed(() => {
  if (!props.definition) return '';
  return t('connectors.drawer.configTitle', { name: tr(props.definition.titleKey) });
});

const visibleFields = computed(() => {
  if (!props.definition) return [];
  const showWebhookFields = form.bot.enabled && form.bot.transportMode === 'webhook';
  return props.definition.fields.filter(
    (field) => showWebhookFields || !WEBHOOK_ONLY_FIELDS.has(field.key),
  );
});

const groupScopeOptions = computed(() => {
  const base = [
    { label: t('connectors.bot.scopeChat'), value: 'chat' },
    { label: t('connectors.bot.scopeMessage'), value: 'per_message' },
  ];
  if (props.definition?.provider === 'feishu') {
    return [{ label: t('connectors.bot.scopeThread'), value: 'thread' }, ...base];
  }
  return base;
});

const urlRows = computed(() => {
  const cur = props.editing;
  const def = props.definition;
  if (!cur || !def) return [];
  if (def.category === 'collaboration') {
    const rows = [
      { label: t('connectors.urls.workbench'), value: cur.urls.workbenchUrl },
      { label: t('connectors.urls.oauthRedirect'), value: cur.urls.oauthRedirectUri },
    ];
    if (form.bot.transportMode === 'webhook') {
      rows.push({ label: t('connectors.urls.webhook'), value: cur.urls.webhookUrl });
    }
    return rows;
  }
  if (def.provider === 'saml') {
    return [
      { label: t('connectors.urls.samlAcs'), value: cur.urls.samlAcsUrl || '' },
      { label: t('connectors.urls.samlMetadata'), value: cur.urls.samlMetadataUrl || '' },
    ].filter((r) => Boolean(r.value));
  }
  if (def.provider === 'scim') {
    return cur.urls.scimBaseUrl
      ? [{ label: t('connectors.urls.scimBase'), value: cur.urls.scimBaseUrl }]
      : [];
  }
  if (def.provider === 'oidc' || def.provider === 'cas') {
    return [{ label: t('connectors.urls.oauthRedirect'), value: cur.urls.oauthRedirectUri }];
  }
  return [];
});

function noAutofillProps(name: string, secret = false): InputHTMLAttributes {
  return {
    autocomplete: secret ? 'new-password' : 'off',
    name,
    'data-lpignore': 'true',
    'data-1p-ignore': 'true',
  } as InputHTMLAttributes;
}

function tr(dynamicKey: string) {
  return t(dynamicKey as MessageKey);
}

function hasCap(cap: ConnectorCapability) {
  return Boolean(props.definition?.capabilities.includes(cap));
}

function secretPlaceholder(field: ConnectorFieldSchema) {
  const saved = props.editing?.secretState?.[field.key];
  if (saved?.configured) {
    return t('connectors.fields.secretSavedHint', { masked: saved.masked || '******' });
  }
  return field.placeholderKey ? tr(field.placeholderKey) : '';
}

async function copyText(val: string) {
  await navigator.clipboard.writeText(val);
  message.success(t('connectors.messages.copied'));
}

watch(
  () => [props.show, props.definition, props.editing] as const,
  ([visible, def, current]) => {
    if (!visible || !def) return;
    testResult.value = null;
    form.secrets = {};
    for (const key of Object.keys(unlockedSecrets)) delete unlockedSecrets[key];
    if (current) {
      form.name = current.name;
      form.enabled = current.enabled;
      form.config = { ...current.config };
      Object.assign(form.sso, current.sso);
      Object.assign(form.directory, {
        enabled: current.directory.enabled,
        rootExternalDeptId: current.directory.rootExternalDeptId,
        syncIntervalMinutes: current.directory.syncIntervalMinutes,
        deactivateMissingUsers: current.directory.deactivateMissingUsers,
        syncDepartmentLeaders: current.directory.syncDepartmentLeaders,
        defaultRoleIds: [...current.directory.defaultRoleIds],
        primaryRoleId: current.directory.primaryRoleId,
      });
      Object.assign(form.bot, {
        enabled: current.bot.enabled,
        transportMode: current.bot.transportMode,
        streamingCard: current.bot.streamingCard,
        openInMovoButton: current.bot.openInMovoButton,
        groupReplyMode: current.bot.groupReplyMode,
        groupSessionScope: current.bot.groupSessionScope,
        knowledgeQaEnabled: current.bot.knowledgeQaEnabled,
      });
    } else {
      form.name = tr(def.titleKey);
      form.enabled = true;
      form.config = Object.fromEntries(
        def.fields.filter((f) => f.fieldType !== 'secret').map((f) => [f.key, f.default ?? '']),
      );
      Object.assign(form.sso, {
        enabled: def.capabilities.includes('sso'), workbenchAutoLogin: true, showOnLoginPage: true,
        autoProvision: true, syncProfileOnLogin: true, defaultDepartmentId: '', defaultRoleIds: [], primaryRoleId: '',
      });
      Object.assign(form.directory, {
        enabled: def.capabilities.includes('directory'), rootExternalDeptId: '0', syncIntervalMinutes: 0,
        deactivateMissingUsers: true, syncDepartmentLeaders: true, defaultRoleIds: [], primaryRoleId: '',
      });
      Object.assign(form.bot, {
        enabled: def.capabilities.includes('bot'),
        transportMode: 'websocket',
        streamingCard: true,
        openInMovoButton: true,
        groupReplyMode: 'mention_only',
        groupSessionScope: def.provider === 'feishu' ? 'thread' : 'chat',
        knowledgeQaEnabled: false,
      });
    }
  },
);

async function runTest() {
  if (!props.definition) return;
  testing.value = true;
  try {
    testResult.value = props.editing
      ? await testSavedConnector(props.editing.id, form.config, form.secrets)
      : await testDraftConnector(props.definition.provider, form.config, form.secrets);
  } finally {
    testing.value = false;
  }
}

async function submit() {
  if (!props.definition) return;
  const resolvedName =
    props.definition.category === 'iam'
      ? form.name.trim() || tr(props.definition.titleKey)
      : (props.editing?.name || tr(props.definition.titleKey)).trim();
  saving.value = true;
  try {
    const dirSynced = hasCap('directory') && form.directory.enabled;
    const ssoRoles = dirSynced ? [...form.directory.defaultRoleIds] : [...form.sso.defaultRoleIds];
    const payload = {
      provider: props.definition.provider,
      name: resolvedName,
      enabled: form.enabled,
      config: form.config,
      secrets: form.secrets,
      sso: {
        ...form.sso,
        autoProvision: dirSynced ? true : form.sso.autoProvision,
        syncProfileOnLogin: dirSynced ? true : form.sso.syncProfileOnLogin,
        defaultDepartmentId: dirSynced ? '' : form.sso.defaultDepartmentId,
        defaultRoleIds: ssoRoles,
        primaryRoleId: ssoRoles[0] || '',
      },
      directory: { ...form.directory, primaryRoleId: form.directory.defaultRoleIds[0] || '' },
      bot: { ...form.bot },
    };
    const saved = props.editing
      ? await updateConnector(props.editing.id, payload)
      : await createConnector(payload);
    message.success(t('connectors.messages.saved'));
    emit('saved', saved);
    emit('update:show', false);
  } catch (err: any) {
    message.error(err?.response?.data?.detail || err?.message || t('legacy.request_failed'));
  } finally {
    saving.value = false;
  }
}
</script>

<style scoped>
.provider-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 12px 14px;
  border: 1px solid #e6ebf5;
  border-radius: 10px;
  background: #f8faff;
}
.provider-banner-left {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.provider-banner-name {
  font-size: 15px;
  font-weight: 700;
  color: #17233d;
}
.provider-banner-desc {
  margin-top: 2px;
  font-size: 12px;
  color: #64748b;
  line-height: 1.45;
}
.provider-banner-switch {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  font-size: 12.5px;
  color: #475569;
}
.cfg-block {
  margin-top: 12px;
  padding: 14px 16px;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  background: #f8fafc;
}
.block-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}
.block-header h4 { margin: 0; font-size: 14px; font-weight: 600; color: #0f172a; }
.two-col { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.compact-item { margin-bottom: 4px; }
.test-alert { margin-bottom: 12px; }
.test-details { font-size: 12.5px; display: flex; flex-direction: column; gap: 4px; }
.urls-box { display: flex; flex-direction: column; gap: 8px; margin-top: 8px; }
.url-row { display: flex; flex-direction: column; gap: 4px; }
.url-label { font-size: 12px; color: #475569; }
.url-copy { display: flex; align-items: center; gap: 8px; }
.url-copy code {
  flex: 1; padding: 6px 8px; border-radius: 6px; background: #ffffff;
  border: 1px solid #cbd5e1; font-size: 12px; overflow-x: auto; white-space: nowrap;
}
.url-hint { margin: 4px 0 0; font-size: 12px; color: #64748b; }
.sso-sync-hint {
  margin: 2px 0 0;
  padding: 8px 10px;
  border-radius: 8px;
  background: #eef4ff;
  color: #3b5998;
  font-size: 12.5px;
  line-height: 1.5;
}
</style>
