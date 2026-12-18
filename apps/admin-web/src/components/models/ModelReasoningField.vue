<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { NButton, NCheckbox, NFormItem, NSelect } from 'naive-ui';
import { fetchReasoningPresets, type ReasoningChoice, type ReasoningPreset, type ReasoningRow } from '@/api/models';
import { t } from '@/composables/i18n';
import ReasoningRows from './ReasoningRows.vue';

const props = defineProps<{ modelValue?: ReasoningChoice | null; modelName: string; recommend?: boolean }>();
const emit = defineEmits<{ (event: 'update:modelValue', value: ReasoningChoice | null): void }>();
const presets = ref<ReasoningPreset[]>([]);
const failed = ref(false);
fetchReasoningPresets().then(rows => { presets.value = rows; }).catch(() => { failed.value = true; });
const detected = computed(() => presets.value.find(row =>
  row.pattern && new RegExp('^' + row.pattern + '(?:-[0-9]{4,8})?$', 'i').test(props.modelName.trim())));
const template = computed(() => presets.value.find(row => row.preset === props.modelValue?.preset) || detected.value);
const rows = computed(() => props.modelValue?.rows || template.value?.rows || []);
function levelLabel(row: ReasoningRow) {
  if (row.label.trim()) return row.label;
  if (row.id.startsWith('r')) return t('models.newLevel');
  const label = t('models.level.' + row.id);
  return row.id === template.value?.balanced ? label + ' · ' + t('models.balanced') : label;
}
const levels = computed(() => [
  { label: t('models.reasoningDefault'), value: '' },
  ...rows.value.map(row => ({ value: row.id, label: levelLabel(row) })),
]);
function change(level: string, allowOverride = !!props.modelValue?.allowOverride, custom = props.modelValue?.rows) {
  emit('update:modelValue', custom?.length ? { preset: 'custom', rows: custom, level, allowOverride }
    : template.value && (level || allowOverride) ? { preset: template.value.preset, level, allowOverride } : null);
}
function edit(next: ReasoningRow[]) {
  const level = props.modelValue?.level || '';
  if (!next.length) return emit('update:modelValue', null);
  change(next.some(row => row.id === level) ? level : '', undefined, next);
}
function reset() {
  const preset = detected.value;
  emit('update:modelValue', preset && (preset.balanced || props.modelValue?.allowOverride) ? { preset: preset.preset, level: preset.balanced, allowOverride: !!props.modelValue?.allowOverride } : null);
}
watch(() => props.modelName.trim(), () => emit('update:modelValue', null));
watch([detected, () => props.modelName.trim()], ([preset]) => {
  if (props.recommend && !props.modelValue && preset?.balanced) reset();
}, { flush: 'post' });
</script>

<template>
  <n-form-item :label="t('models.reasoning')" :show-feedback="false" class="reasoning-item">
    <div class="reasoning-fields">
      <n-select :value="modelValue?.level || ''" :options="levels" :disabled="!rows.length" @update:value="value => change(value)" />
      <n-checkbox v-if="rows.length" :checked="!!modelValue?.allowOverride"
        @update:checked="value => change(modelValue?.level || '', value)">{{ t('models.reasoningOverride') }}</n-checkbox>
      <details>
        <summary>{{ t('models.advanced') }} · {{ modelValue?.rows ? t('models.custom') : template?.preset || t('models.unrecognized') }}</summary>
        <div class="controls">
          <n-select size="small" filterable :placeholder="t('models.loadTemplate')" :value="null"
            :options="presets.map(item => ({ label: item.preset, value: item.preset }))"
            @update:value="name => edit(presets.find(item => item.preset === name)?.rows || [])" />
          <n-button v-if="detected || modelValue" size="small" text type="primary" :disabled="failed" @click="reset">
            {{ t(detected ? 'models.restore' : 'models.clearMapping') }}
          </n-button>
        </div>
        <ReasoningRows :rows="rows" @change="edit" />
      </details>
      <small v-if="failed" role="alert">{{ t('models.reasoningFailed') }}</small>
    </div>
  </n-form-item>
</template>

<style scoped>
.reasoning-item { margin-bottom: 20px; }
.reasoning-fields { display: grid; width: 100%; gap: 10px; grid-template-columns: minmax(0,1fr); }
details { background: #f7f9fc; padding: 10px 12px; border-radius: 10px; color: #435571; font-size: 13px; }
summary { cursor: pointer; }
.controls { display: flex; align-items: center; gap: 12px; margin: 12px 0; }
small { color: #c23846; }
</style>
