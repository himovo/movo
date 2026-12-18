<script setup lang="ts">
import { ref } from 'vue';
import { NButton, NInputNumber, useMessage } from 'naive-ui';
import { testKnowledgeModelInstance } from '@/api/models';
import { t } from '@/composables/i18n';

const props = defineProps<{ instanceId: string; modelValue: number }>();
const emit = defineEmits<{ (event: 'update:modelValue', value: number): void }>();
const message = useMessage();
const busy = ref(false);

async function detect() {
  const id = props.instanceId;
  if (!id || busy.value) return;
  busy.value = true;
  try {
    const { success, dimension } = await testKnowledgeModelInstance(id, 'embedding');
    if (props.instanceId !== id) return;
    if (!success || !dimension || !Number.isInteger(dimension) || dimension < 1 || dimension > 20000) {
      message.error(t('models.detectFailed'));
      return;
    }
    emit('update:modelValue', dimension);
    message.success(t('models.dimensionChanged'));
  } catch {
    if (props.instanceId === id) message.error(t('models.detectFailed'));
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <n-input-number :value="modelValue" :min="1" :max="20000" :disabled="busy" style="flex: 1; min-width: 0"
    @update:value="value => value !== null && emit('update:modelValue', value)" />
  <n-button text type="primary" style="margin-left: 8px" :loading="busy" :disabled="!instanceId" @click="detect">
    {{ t('models.detectDimension') }}
  </n-button>
</template>
