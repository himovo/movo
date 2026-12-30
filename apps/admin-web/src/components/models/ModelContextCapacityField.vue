<script setup lang="ts">
import { computed } from 'vue';
import { NFormItem, NInputNumber } from 'naive-ui';
import { t } from '@/composables/i18n';

const props = defineProps<{ modelValue?: number }>();
const emit = defineEmits<{ (event: 'update:modelValue', value: number): void }>();
const capacityK = computed({
  get: () => (props.modelValue || 0) / 1000,
  set: (value: number | null) => emit('update:modelValue', Math.round((value || 0) * 1000)),
});
</script>

<template>
  <n-form-item :label="t('models.contextCapacity')">
    <div class="context-capacity-field">
      <n-input-number
        v-model:value="capacityK"
        :min="0"
        :max="5000"
        :precision="3"
        :show-button="false"
        class="context-capacity-input"
      >
        <template #suffix>K tokens</template>
      </n-input-number>
      <p v-if="!modelValue" class="context-capacity-hint">{{ t('models.contextAutoHint') }}</p>
    </div>
  </n-form-item>
</template>

<style scoped>
.context-capacity-field {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.context-capacity-input {
  width: 100%;
  max-width: 260px;
}
.context-capacity-hint {
  margin: 0;
  font-size: 12px;
  line-height: 1.55;
  color: #64748b;
}
:global(html.dark) .context-capacity-hint {
  color: #94a3b8;
}
</style>
