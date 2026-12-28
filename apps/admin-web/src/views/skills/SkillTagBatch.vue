<script setup lang="ts">
import { ref } from 'vue'
import { t } from '@/composables/i18n'
import { useTagState } from './useSkillTags'
const props = defineProps<{ rows: {id:string}[] }>()
const { options, batch, selected, busy, assign } = useTagState()
const tags = ref<string[]>([])
function cancel() {
  batch.value = false
  selected.value.clear()
}
async function submit(remove: boolean) {
  if (await assign([...selected.value], remove ? [] : tags.value, remove ? tags.value : [])) cancel()
}
function selectAll() {
  props.rows.forEach(row => selected.value.add(row.id))
}
</script>
<template>
  <div class="bar">
    <strong>{{ t('skillTags.selected', { n: selected.size }) }}</strong>
    <n-button text @click="selectAll">{{ t('skillTags.select') }}</n-button>
    <n-button text @click="selected.clear()">{{ t('skillTags.clear') }}</n-button>
    <n-select v-model:value="tags" multiple filterable clearable :options="options" :max-tag-count="1" style="width:200px" :placeholder="t('skillTags.assign')" />
    <n-button v-for="mode in ['append','detach']" :key="mode" :type="mode === 'append' ? 'primary' : 'default'" :disabled="busy || !tags.length || !selected.size" @click="submit(mode === 'detach')">{{ t('skillTags.' + mode) }}</n-button>
    <n-button text :disabled="busy" @click="cancel">{{ t('skillTags.cancel') }}</n-button>
  </div>
</template>
<style scoped>
.bar { display:flex; flex-wrap:wrap; gap:14px; align-items:center; padding:12px; background:#f1f6ff; border-radius:12px; margin:10px 0; color:#234582 }
</style>
