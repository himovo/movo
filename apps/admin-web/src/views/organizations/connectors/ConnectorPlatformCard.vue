<template>
  <article
    class="platform-card"
    tabindex="0"
    role="button"
    @click="emit('configure', definition)"
    @keydown.enter.prevent="emit('configure', definition)"
  >
    <div class="card-head">
      <div class="card-identity">
        <ProviderIcon :provider="definition.provider" />
        <div class="card-id-text">
          <div class="card-title-row">
            <span class="card-name">{{ tr(definition.titleKey) }}</span>
            <n-tag size="small" :bordered="false" class="status-unconfigured">
              {{ t('connectors.status.unconfigured') }}
            </n-tag>
          </div>
          <span class="card-sub">{{ definition.provider }}</span>
        </div>
      </div>
    </div>

    <p class="card-desc">{{ tr(definition.descriptionKey) }}</p>

    <div class="cap-pills">
      <n-tag v-for="cap in definition.capabilities" :key="cap" size="small" :bordered="false" type="info">
        {{ capLabel(cap) }}
      </n-tag>
    </div>

    <div class="card-footer">
      <n-button size="small" quaternary @click.stop="emit('guide', definition.provider)">
        {{ t('connectors.actions.guide') }}
      </n-button>
      <n-button type="primary" size="small" strong @click.stop="emit('configure', definition)">
        {{ t('connectors.actions.setupNow') }}
      </n-button>
    </div>
  </article>
</template>

<script setup lang="ts">
import { NButton, NTag } from 'naive-ui';
import type { ConnectorCapability, ConnectorDefinition } from '@/api/connectors';
import { t } from '@/composables/i18n';
import type { MessageKey } from '@/locales/messages';
import ProviderIcon from './ProviderIcon.vue';

defineProps<{ definition: ConnectorDefinition }>();
const emit = defineEmits<{
  configure: [definition: ConnectorDefinition];
  guide: [provider: string];
}>();

function tr(key: string) {
  return t(key as MessageKey);
}

function capLabel(cap: ConnectorCapability) {
  if (cap === 'sso') return t('connectors.capabilities.sso');
  if (cap === 'directory') return t('connectors.capabilities.directory');
  return t('connectors.capabilities.bot');
}
</script>

<style scoped>
.platform-card {
  min-height: 210px;
  padding: 16px;
  border: 1px dashed #cfd9ea;
  border-radius: 10px;
  background: linear-gradient(180deg, #fcfdff, #f8faff);
  display: flex;
  flex-direction: column;
  cursor: pointer;
  transition: border-color 0.2s, box-shadow 0.2s, transform 0.2s, background 0.2s;
}
.platform-card:hover {
  border-style: solid;
  border-color: rgba(45, 99, 255, 0.45);
  background: #fff;
  box-shadow: 0 12px 28px rgba(33, 58, 126, 0.1), 0 3px 8px rgba(33, 58, 126, 0.05);
  transform: translateY(-2px);
}
.card-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
}
.card-identity {
  display: flex;
  align-items: center;
  gap: 12px;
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
  color: #8b97a8;
}
.status-unconfigured {
  background: #eef2f8;
  color: #606f8a;
}
.card-desc {
  margin: 12px 0 0;
  font-size: 13px;
  line-height: 1.55;
  color: #5f6f85;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}
.cap-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 12px;
}
.card-footer {
  margin-top: auto;
  padding-top: 14px;
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
