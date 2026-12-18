<template>
  <n-card :title="t('graph.settings')" size="small">
    <n-space vertical :size="16">
      <div class="setting-row"><span>{{ t('graph.enabled') }}</span><n-switch v-model:value="draft.enabled" /></div>
      <div class="setting-row"><span>{{ t('graph.auto') }}</span><n-switch v-model:value="draft.autoGenerate" :disabled="!draft.enabled" /></div>
      <div><div class="field-label">{{ t('graph.model') }}</div><n-select v-model:value="draft.modelInstanceId" :options="modelOptions" :disabled="!draft.enabled" filterable /></div>
      <div>
        <div class="field-label">{{ t('graph.relationTypes') }}</div>
        <n-select v-model:value="draft.relationTypes" :options="relationOptions" :disabled="!draft.enabled" :max-tag-count="4" multiple filterable />
        <div class="custom-relation-row">
          <n-input v-model:value="newRelationType" :disabled="!draft.enabled" :maxlength="40" :placeholder="t('graph.customRelationPlaceholder')" @keyup.enter="addRelationType" />
          <n-button :disabled="!draft.enabled || !newRelationType.trim()" @click="addRelationType"><template #icon><n-icon><AddOutline /></n-icon></template>{{ t('graph.addRelationType') }}</n-button>
        </div>
        <p class="setting-help">{{ t('graph.relationTypeHelp') }}</p>
      </div>
      <p class="setting-help">{{ t('graph.settingsHelp') }}</p>
      <n-button type="primary" :loading="saving" @click="save"><template #icon><n-icon><SaveOutline /></n-icon></template>{{ t('wiki.save') }}</n-button>
    </n-space>
  </n-card>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { NButton, NCard, NIcon, NInput, NSelect, NSpace, NSwitch, useMessage } from 'naive-ui';
import { AddOutline, SaveOutline } from '@vicons/ionicons5';
import { fetchModelInstances, type ModelInstanceItem } from '@/api/models';
import { saveKnowledgeSettings, type KnowledgeSettings } from '@/api/knowledge-settings';
import { t } from '@/composables/i18n';
import { graphRelationPresets } from './graphRelationPresets';

const props = defineProps<{ settings: KnowledgeSettings }>();
const emit = defineEmits<{ saved: [settings: KnowledgeSettings] }>();
const message = useMessage();
const draft = ref({ ...props.settings.graph });
const models = ref<ModelInstanceItem[]>([]);
const saving = ref(false);
const newRelationType = ref('');
watch(() => props.settings.graph, value => { draft.value = { ...value }; }, { deep: true });
const modelOptions = computed(() => models.value.filter(item => item.status === 'active' && item.capabilities.includes('chat')).map(item => ({ label: `${item.displayName} · ${item.modelName}`, value: item.id })));
const presetRelationTypes = graphRelationPresets;
const relationOptions = computed(() => [
  ...presetRelationTypes.map(value => ({ label: t(`graph.relation.${value}`), value })),
  ...draft.value.relationTypes.filter(value => !presetRelationTypes.includes(value)).map(value => ({ label: value, value })),
]);
function addRelationType() {
  let value = newRelationType.value.normalize('NFKC').trim();
  if (!value || value.length > 40 || !/^[\p{L}\p{N}_ -]+$/u.test(value) || !/\p{L}/u.test(value)) {
    message.error(t('graph.invalidRelationType'));
    return;
  }
  value = presetRelationTypes.find(item => item.toLowerCase() === value.toLowerCase()) || value;
  if (draft.value.relationTypes.some(item => item.toLocaleLowerCase() === value.toLocaleLowerCase())) {
    message.warning(t('graph.duplicateRelationType'));
    return;
  }
  if (draft.value.relationTypes.length >= 40) {
    message.warning(t('graph.relationTypeLimit'));
    return;
  }
  draft.value.relationTypes = [...draft.value.relationTypes, value];
  newRelationType.value = '';
}
onMounted(async () => { try { models.value = await fetchModelInstances(); } catch { message.error(t('wiki.loadingFailed')); } });
async function save() {
  if (draft.value.relationTypes.length > 40) { message.error(t('graph.relationTypeLimit')); return; }
  if (draft.value.enabled && !draft.value.modelInstanceId) { message.error(t('graph.modelRequired')); return; }
  if (draft.value.enabled && !draft.value.relationTypes.length) { message.error(t('graph.relationTypesRequired')); return; }
  saving.value = true;
  try {
    emit('saved', await saveKnowledgeSettings({ ...props.settings, graph: { ...draft.value } }, 'graph'));
    message.success(t('wiki.saved'));
  } catch { message.error(t('wiki.failed')); }
  finally { saving.value = false; }
}
</script>

<style scoped>
.setting-row { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
.field-label { margin-bottom: 8px; font-weight: 500; }
.setting-help { margin: 0; color: #7b879b; font-size: 12px; line-height: 1.6; }
.custom-relation-row { display: flex; gap: 8px; margin: 10px 0 6px; }
.custom-relation-row .n-input { min-width: 0; flex: 1; }
@media (max-width: 520px) { .custom-relation-row { flex-wrap: wrap; } .custom-relation-row .n-button { width: 100%; } }
</style>
