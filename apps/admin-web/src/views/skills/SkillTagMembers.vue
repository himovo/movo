<script setup lang="ts">
import { computed, ref } from 'vue'
import { NVirtualList, NRadioButton } from 'naive-ui'
import { t } from '@/composables/i18n'
import type { SkillItem } from '@/api/skills'
import { useTagState, type Tag } from './useSkillTags'
const props = defineProps<{ tag: Tag; skills: SkillItem[]; types: {value:string; label:string}[] }>()
const emit = defineEmits<{ back: [] }>()
const { busy, change, catalog } = useTagState()
const original = new Set(props.tag.skillIds)
const picked = ref(new Set(original))
const revision = catalog.value.revision
const query = ref('')
const type = ref<string|null>(null)
const scope = ref('all')
const matches = computed(() => props.skills.filter(row =>
  (!type.value || row.type === type.value) &&
  (scope.value === 'all' || picked.value.has(row.id) === (scope.value === 'linked')) &&
  row.name.toLowerCase().includes(query.value.trim().toLowerCase())))
const add = computed(() => [...picked.value].filter(id => !original.has(id)))
const remove = computed(() => [...original].filter(id => !picked.value.has(id)))
const dirty = computed(() => !!(add.value.length || remove.value.length))
function canLeave() { return !dirty.value || window.confirm(t('skillTags.discard')) }
defineExpose({ canLeave })
async function save() {
  if (await change('members', { ids: [props.tag.id], add: add.value, remove: remove.value }, revision)) emit('back')
}
</script>
<template>
  <div class="line">
    <n-button text @click="canLeave() && emit('back')">← {{ t('skillTags.back') }}</n-button>
    <strong>{{ tag.name }}</strong>
    {{ t('skillTags.count',{ n:picked.size }) }}
  </div>
  <div class="line">
    <n-input v-model:value="query" clearable :placeholder="t('skillTags.find')" />
    <n-select v-model:value="type" clearable :options="types" :placeholder="t('skillTags.types')" />
  </div>
  <n-radio-group v-model:value="scope" size="small">
    <n-radio-button v-for="mode in ['all','linked','other']" :key="mode" :value="mode">{{ t('skillTags.'+mode) }}</n-radio-button>
  </n-radio-group>
  <n-virtual-list :key="scope+query+type" :items="matches" key-field="id" :item-size="48" style="height:calc(100dvh - 338px);min-height:144px">
    <template #default="{ item }">
      <div :key="item.id" class="member">
        <n-checkbox :disabled="busy" :checked="picked.has(item.id)" @update:checked="(value: boolean) => value ? picked.add(item.id) : picked.delete(item.id)">
          <span :title="item.name">{{ item.name }}</span>
        </n-checkbox>
        <small>{{ types.find(option => option.value === item.type)?.label }}</small>
      </div>
    </template>
  </n-virtual-list>
  <div class="line">
    <n-button :disabled="busy" @click="canLeave() && emit('back')">{{ t('skillTags.cancel') }}</n-button>
    <n-button type="primary" :loading="busy" :disabled="!dirty" @click="save">{{ t('skillTags.save') }}</n-button>
  </div>
</template>
<style scoped>
.line,.member { display:flex; align-items:center; justify-content:space-between; gap:12px; white-space:nowrap }
.line { margin:12px 0 }
.member { height:48px; border-bottom:1px solid #edf1f6; overflow:hidden }
strong,.member :deep(.n-checkbox__label) { overflow:hidden; text-overflow:ellipsis }
.member :deep(.n-checkbox) { min-width:0 }
small { color:#64748b }
</style>
