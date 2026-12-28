<script setup lang="ts">
import { computed, ref } from 'vue'
import { NButton, NInput, NModal, NCheckbox, NRadio } from 'naive-ui'
import type { SelectOption } from 'naive-ui'
import { useLocale } from '@/composables/i18n'
import labels from './selection.json'
const props = defineProps<{
  value: string | string[] | null
  options: SelectOption[]
  multiple?: boolean
  clearable?: boolean
  placeholder?: string
}>()
const emit = defineEmits<{ 'update:value': [value: any] }>()
const visible = ref(false),
  term = ref(''),
  ids = ref<string[]>([])
const { locale } = useLocale()
const t = computed(() => labels[locale.value])
const label = computed(() =>
  props.options
    .filter((o) => (Array.isArray(props.value) ? props.value.includes(String(o.value)) : props.value === o.value))
    .map((o) => o.label)
    .join(', '),
)
const filtered = computed(() =>
  props.options.filter((o) => String(o.label).toLowerCase().includes(term.value.trim().toLowerCase())),
)
function open() {
  ids.value = Array.isArray(props.value) ? [...props.value] : props.value ? [props.value] : []
  term.value = ''
  visible.value = true
}
function select(id: string) {
  ids.value = !props.multiple
    ? [id]
    : ids.value.includes(id)
      ? ids.value.filter((i) => i !== id)
      : [...ids.value, id]
}
</script>
<template>
  <n-button block @click="open"
    ><span class="summary">{{ label || placeholder || t.unit }}</span></n-button
  >
  <n-modal v-model:show="visible" preset="card" :title="t.unit" style="width: min(660px, 94vw)">
    <n-input v-model:value="term" clearable :placeholder="t.departments" />
    <div class="rows">
      <div v-for="o in filtered" :key="String(o.value)">
        <component
          :is="multiple ? NCheckbox : NRadio"
          :disabled="o.disabled"
          :checked="ids.includes(String(o.value))"
          @update:checked="select(String(o.value))"
          >{{ o.label }}</component
        >
      </div>
    </div>
    <template #footer>
      <footer>
        <n-button v-if="clearable || multiple" text @click="ids = []">{{ t.clear }}</n-button>
        <span>{{ t.selected }} · {{ ids.length }}</span>
        <n-button @click="visible = false">{{ t.cancel }}</n-button>
        <n-button
          type="primary"
          :disabled="!ids.length && !clearable && !multiple"
          @click="
            emit('update:value', multiple ? ids : ids[0] || null);
            visible = false
          "
          >{{ t.apply }}</n-button
        >
      </footer>
    </template>
  </n-modal>
</template>
<style scoped>
.rows {
  overflow: auto;
  height: 46vh;
  margin: 12px 0;
}
.rows > div {
  padding: 10px 4px;
  border-bottom: 1px solid #8883;
}
.summary {
  max-width: 260px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 14px;
}
</style>
