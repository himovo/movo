<script setup lang="ts">
import { NButton, NInput, NSelect } from 'naive-ui';
import type { ReasoningRow } from '@/api/models';
import { t } from '@/composables/i18n';

const props = defineProps<{ rows: ReasoningRow[] }>();
const emit = defineEmits<{ (event: 'change', value: ReasoningRow[]): void }>();
function update(id: string, patch: Partial<ReasoningRow>) {
  emit('change', props.rows.map(row => row.id === id ? { ...row, ...patch } : row));
}
function add() {
  const id = 'r' + Array.from(crypto.getRandomValues(new Uint8Array(12)), n => String.fromCharCode(97 + n % 26)).join('');
  const previous = props.rows.at(-1);
  emit('change', [...props.rows, { id, label: t('models.newLevel') + ' ' + (props.rows.length + 1),
    field: previous?.field || 'reasoning_effort', kind: previous?.kind || 'string', value: '' }]);
}
</script>
<template>
  <div class="mapping">
    <span v-for="key in ['name','field','type','value']" :key="key">{{ t('models.mapping.' + key) }}</span><span />
    <template v-for="row in rows" :key="row.id">
      <n-input size="small" :maxlength="40" :value="row.label" :placeholder="row.id.startsWith('r') ? t('models.newLevel') : t('models.level.' + row.id)"
        @update:value="label => update(row.id, { label })" />
      <n-input size="small" :value="row.field" placeholder="thinking.type" @update:value="field => update(row.id, { field })" />
      <n-select size="small" :value="row.kind" :options="['string','number','boolean'].map(value => ({value, label: t('models.' + value)}))"
        @update:value="kind => update(row.id, { kind, value: kind === 'boolean' ? 'true' : '' })" />
      <n-select v-if="row.kind === 'boolean'" size="small" :value="row.value" :options="['true','false'].map(value => ({value,label:value}))"
        @update:value="value => update(row.id, { value })" />
      <n-input v-else size="small" :value="row.value" :maxlength="128" :status="!row.value.trim() || (row.kind === 'number' && !Number.isFinite(Number(row.value))) ? 'error' : undefined"
        @update:value="value => update(row.id, { value })" />
      <n-button text :aria-label="t('models.removeLevel')" @click="emit('change', rows.filter(item => item.id !== row.id))">×</n-button>
    </template>
  </div>
  <n-button text type="primary" size="small" :disabled="rows.length >= 16" @click="add">＋ {{ t('models.addLevel') }}</n-button>
</template>
<style scoped>
.mapping { display: grid; grid-template-columns: minmax(76px,1fr) minmax(130px,1.8fr) 88px minmax(75px,1fr) 18px; align-items: center; gap: 8px 5px; margin-bottom: 12px; overflow-x: auto; padding: 2px; }
.mapping > span { font-size: 12px; color: #60728d; }
</style>
