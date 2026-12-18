<template>
  <n-card :title="t('wiki.settings')" size="small">
    <n-space vertical :size="16">
      <div class="wiki-setting-row"><span>{{ t('wiki.enabled') }}</span><n-switch v-model:value="draft.enabled" /></div>
      <div class="wiki-setting-row"><span>{{ t('wiki.auto') }}</span><n-switch v-model:value="draft.autoGenerate" :disabled="!draft.enabled" /></div>
      <div>
        <div class="wiki-field-label">{{ t('wiki.model') }}</div>
        <n-select v-model:value="draft.modelInstanceId" :options="modelOptions" :disabled="!draft.enabled" filterable />
      </div>
      <div>
        <div class="wiki-field-label">{{ t('wiki.granularity') }}</div>
        <n-select v-model:value="draft.granularity" :options="granularityOptions" :disabled="!draft.enabled" />
      </div>
      <div>
        <div class="wiki-field-label">{{ t('wiki.language') }}</div>
        <n-select v-model:value="draft.language" :options="languageOptions" :disabled="!draft.enabled" />
      </div>
      <n-button type="primary" :loading="saving" @click="save">{{ t('wiki.save') }}</n-button>
    </n-space>
  </n-card>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { NButton, NCard, NSelect, NSpace, NSwitch, useMessage } from 'naive-ui';
import { t } from '@/composables/i18n';
import { fetchModelInstances, type ModelInstanceItem } from '@/api/models';
import { saveKnowledgeSettings, type KnowledgeSettings } from '@/api/knowledge-settings';

const props = defineProps<{ settings: KnowledgeSettings }>();
const emit = defineEmits<{ saved: [settings: KnowledgeSettings] }>();
const message = useMessage();
const draft = ref<KnowledgeSettings['wiki']>({ ...props.settings.wiki });
const models = ref<ModelInstanceItem[]>([]);
const saving = ref(false);
watch(() => props.settings.wiki, (value) => { draft.value = { ...value }; }, { deep: true });
const modelOptions = computed(() => models.value.filter(item => item.status === 'active' && item.capabilities.includes('chat')).map(item => ({ label: `${item.displayName} · ${item.modelName}`, value: item.id })));
const granularityOptions = computed(() => ['focused', 'standard', 'exhaustive'].map(value => ({ label: t(`wiki.${value}`), value })));
const languageOptions = computed(() => [{ label: t('wiki.languageAuto'), value: 'auto' }, { label: t('wiki.languageZh'), value: 'zh' }, { label: t('wiki.languageEn'), value: 'en' }]);
onMounted(async () => { try { models.value = await fetchModelInstances(); } catch { message.error(t('wiki.loadingFailed')); } });
async function save() {
  if (draft.value.enabled && !draft.value.modelInstanceId) { message.error(t('wiki.model')); return; }
  saving.value = true;
  try {
    const saved = await saveKnowledgeSettings({ ...props.settings, wiki: { ...draft.value } }, 'wiki');
    emit('saved', saved);
    message.success(t('wiki.saved'));
  } catch { message.error(t('wiki.failed')); }
  finally { saving.value = false; }
}
</script>

<style scoped>
.wiki-setting-row { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
.wiki-field-label { margin-bottom: 8px; font-weight: 500; }
</style>
