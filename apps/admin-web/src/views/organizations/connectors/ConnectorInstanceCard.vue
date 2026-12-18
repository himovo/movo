<template>
  <article
    class="instance-card"
    :class="{ 'instance-card-disabled': !item.enabled }"
    tabindex="0"
    role="button"
    @click="emit('configure', item)"
    @keydown.enter.prevent="emit('configure', item)"
  >
    <div class="card-head">
      <div class="card-identity">
        <ProviderIcon :provider="item.provider" />
        <div class="card-id-text">
          <div class="card-title-row">
            <span class="card-name">{{ item.name }}</span>
            <n-tag size="small" :bordered="false" :type="item.enabled ? 'success' : 'default'">
              {{ item.enabled ? t('connectors.status.enabled') : t('connectors.status.disabled') }}
            </n-tag>
          </div>
          <span class="card-sub">{{ providerTitle }} · {{ subIdentifier }}</span>
        </div>
      </div>
    </div>

    <div class="cap-pills">
      <n-tag v-if="item.sso.enabled" size="small" type="info" :bordered="false">
        {{ t('connectors.capabilities.sso') }}
      </n-tag>
      <n-tag v-if="item.directory.enabled" size="small" type="success" :bordered="false">
        {{ t('connectors.capabilities.directory') }}
      </n-tag>
      <n-tag v-if="item.bot.enabled" size="small" :type="botBadgeType" :bordered="false">
        {{ botStateLabel }}
      </n-tag>
    </div>

    <div v-if="item.directory.enabled" class="sync-status-line">
      <span>{{ syncStateLabel }}</span>
      <span v-if="item.directory.lastSyncAt"> · {{ formatAdminDateTime(item.directory.lastSyncAt, '') }}</span>
    </div>

    <div v-if="item.bot.enabled && item.bot.runtimeStatus?.lastError" class="bot-error-line">
      {{ item.bot.runtimeStatus.lastError }}
    </div>

    <div class="card-actions" @click.stop>
      <n-space :size="8">
        <n-button size="small" type="primary" secondary @click="emit('configure', item)">
          {{ t('connectors.actions.configure') }}
        </n-button>
        <n-button
          v-if="item.capabilities.includes('directory')"
          size="small"
          :loading="syncing"
          @click="emit('sync', item)"
        >
          {{ t('connectors.actions.syncNow') }}
        </n-button>
        <n-button
          v-if="item.capabilities.includes('directory')"
          size="small"
          quaternary
          @click="emit('history', item)"
        >
          {{ t('connectors.actions.syncHistory') }}
        </n-button>
        <n-button size="small" quaternary @click="emit('guide', item.provider)">
          {{ t('connectors.actions.guide') }}
        </n-button>
      </n-space>
      <n-button size="small" quaternary type="error" @click="emit('delete', item)">
        {{ t('connectors.actions.delete') }}
      </n-button>
    </div>
  </article>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { NButton, NSpace, NTag } from 'naive-ui';
import type { ConnectorItem } from '@/api/connectors';
import { t } from '@/composables/i18n';
import { formatAdminDateTime } from '@/composables/adminTimezone';
import ProviderIcon from './ProviderIcon.vue';

const props = defineProps<{
  item: ConnectorItem;
  providerTitle: string;
  syncing: boolean;
}>();

const emit = defineEmits<{
  configure: [item: ConnectorItem];
  sync: [item: ConnectorItem];
  history: [item: ConnectorItem];
  guide: [provider: string];
  delete: [item: ConnectorItem];
}>();

const subIdentifier = computed(() =>
  String(
    props.item.config.app_id ||
      props.item.config.client_id ||
      props.item.config.corp_id ||
      props.item.config.issuer_url ||
      props.item.config.idp_entity_id ||
      props.item.config.server_url ||
      props.item.config.cas_server_url ||
      props.item.id,
  ),
);

const botBadgeType = computed<'success' | 'warning' | 'error' | 'default'>(() => {
  const st = props.item.bot.runtimeStatus?.state || 'idle';
  if (st === 'connected' || st === 'webhook_active') return 'success';
  if (st === 'error') return 'error';
  if (st === 'connecting' || st === 'idle') return 'warning';
  return 'default';
});

const botStateLabel = computed(() => {
  const st = props.item.bot.runtimeStatus?.state || 'idle';
  if (st === 'connected') return t('connectors.botState.connected');
  if (st === 'connecting') return t('connectors.botState.connecting');
  if (st === 'webhook_active') return t('connectors.botState.webhook_active');
  if (st === 'error') return t('connectors.botState.error');
  if (st === 'stopped') return t('connectors.botState.stopped');
  return t('connectors.botState.idle');
});

const syncStateLabel = computed(() => {
  const status = props.item.directory.lastSyncStatus;
  if (status === 'succeeded') return t('connectors.syncState.succeeded');
  if (status === 'completed_with_errors') return t('connectors.syncState.completed_with_errors');
  if (status === 'running') return t('connectors.syncState.running');
  if (status === 'failed') return t('connectors.syncState.failed');
  return t('connectors.syncState.never');
});
</script>

<style scoped>
.instance-card {
  min-height: 210px;
  padding: 16px;
  border: 1px solid rgba(28, 45, 82, 0.09);
  border-radius: 10px;
  background: #fff;
  box-shadow: 0 6px 16px rgba(15, 31, 69, 0.05), 0 1px 2px rgba(15, 31, 69, 0.03);
  display: flex;
  flex-direction: column;
  cursor: pointer;
  transition: border-color 0.2s, box-shadow 0.2s, transform 0.2s;
}
.instance-card:hover {
  border-color: rgba(45, 99, 255, 0.4);
  box-shadow: 0 12px 28px rgba(33, 58, 126, 0.12), 0 3px 8px rgba(33, 58, 126, 0.06);
  transform: translateY(-2px);
}
.instance-card-disabled {
  background: linear-gradient(180deg, #fbfcfe, #f6f8fc);
}
.card-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
}
.card-identity {
  display: flex;
  gap: 12px;
  align-items: center;
  min-width: 0;
}
.card-id-text {
  min-width: 0;
}
.card-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.card-name {
  font-size: 15px;
  font-weight: 700;
  color: #17233d;
}
.card-sub {
  display: block;
  margin-top: 2px;
  font-size: 12px;
  color: #64748b;
  word-break: break-all;
}
.cap-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 14px;
}
.sync-status-line {
  margin-top: 10px;
  font-size: 12px;
  color: #475569;
}
.bot-error-line {
  margin-top: 6px;
  font-size: 12px;
  color: #dc2626;
}
.card-actions {
  margin-top: auto;
  padding-top: 14px;
  border-top: 1px solid #edf1f7;
  display: flex;
  align-items: center;
  justify-content: space-between;
}
</style>
