<script setup lang="ts">
import { computed, ref } from 'vue';
import { NButton, NForm, NFormItem, NModal, NSelect, NSpace, useMessage } from 'naive-ui';
import { setDefaultModelInstance, type ModelInstanceItem, type ModelGroupItem, type ReasoningChoice } from '@/api/models';
import { t } from '@/composables/i18n';
import ModelReasoningField from './ModelReasoningField.vue';

const props = defineProps<{ models: ModelInstanceItem[]; groups: ModelGroupItem[] }>();
const emit = defineEmits<{ (event: 'saved'): void }>();
const message = useMessage();
const show = ref(false);
const saving = ref(false);
const selected = ref('');
const reasoning = ref<ReasoningChoice | null>(null);
const candidates = computed(() => props.models.filter(model =>
  model.status === 'active' && model.capabilities.includes('chat') &&
  (!model.groupId || props.groups.some(group => group.id === model.groupId && group.status === 'active'))));
const current = computed(() => candidates.value.find(model => model.isDefault));
const target = computed(() => candidates.value.find(model => model.id === selected.value));
const options = computed(() => candidates.value.map(model => ({
  value: model.id,
  label: [model.displayName, props.groups.find(group => group.id === model.groupId)?.name || model.providerName,
    model.displayName !== model.modelName ? model.modelName : ''].filter(Boolean).join(' · '),
})));
function select(id: string) {
  selected.value = id;
  reasoning.value = target.value?.reasoning || null;
}
function open() {
  select(current.value?.id || candidates.value[0].id);
  show.value = true;
}
async function save() {
  if (!target.value || saving.value) return;
  saving.value = true;
  try {
    await setDefaultModelInstance(target.value.id, reasoning.value);
    message.success(t('models.defaultSaved'));
    show.value = false;
    emit('saved');
  } catch {
    message.error(t('models.defaultFailed'));
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <template v-if="candidates.length">
    <n-button secondary :title="current?.displayName || t('models.byPriority')" @click="open">
      <template #icon>
        <svg viewBox="0 0 24 24" aria-hidden="true" stroke-linecap="round" stroke-linejoin="round">
          <path d="M12 3l2.8 5.8 6.4.9-4.6 4.5 1.1 6.4-5.7-3-5.7 3 1.1-6.4-4.6-4.5 6.4-.9z"/>
        </svg>
      </template>
      {{ t('legacy.default_model') }}
    </n-button>
    <n-modal v-model:show="show" preset="card" :title="t('legacy.configure_default_chat_model')" style="width:min(610px,94vw)" :mask-closable="!saving">
      <n-form :disabled="saving" label-placement="top">
        <n-form-item :label="t('legacy.default_model')">
          <n-select :options="options" :value="selected" filterable @update:value="select" />
        </n-form-item>
        <ModelReasoningField v-if="target && target.providerType !== 'azure_openai'" :key="target.id"
          v-model="reasoning" :model-name="target.modelName" :recommend="!target.reasoning" />
        <p class="default-note">{{ t('models.defaultHint') }}</p>
      </n-form>
      <template #footer>
        <n-space justify="end">
          <n-button :disabled="saving" @click="show = false">{{ t('legacy.cancel') }}</n-button>
          <n-button type="primary" :disabled="!target" :loading="saving" @click="save">{{ t('legacy.save') }}</n-button>
        </n-space>
      </template>
    </n-modal>
  </template>
</template>

<style scoped>
.default-note { font-size: 13px; line-height: 1.7; opacity: .78; margin: 0; }
</style>
