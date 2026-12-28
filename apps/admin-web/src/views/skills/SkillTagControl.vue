<script setup lang="ts">
import { computed, ref } from 'vue'
import { NVirtualList } from 'naive-ui'
import { t } from '@/composables/i18n'
import { tagStyle } from '@/skillTagColors'
import { useTagState } from './useSkillTags'

const props = defineProps<{ skill?: string }>()
const { busy, catalog, index, assign, change, draft } = useTagState()
const query = ref('')
const tags = computed(() => props.skill ? index.value.get(props.skill) || [] : catalog.value.tags.filter(tag => draft.value.includes(tag.id)))
const selected = computed(() => new Set(tags.value.map(tag => tag.id)))
const matches = computed(() => catalog.value.tags.filter(tag => tag.name.toLowerCase().includes(query.value.trim().toLowerCase())))
async function toggle(id: string) {
  const has = selected.value.has(id)
  if (props.skill) await assign([props.skill], has ? [] : [id], has ? [id] : [])
  else draft.value = has ? draft.value.filter(key => key !== id) : [...draft.value, id]
}
async function create() {
  const name = query.value.trim()
  if (!name || busy.value) return
  const created = await change('create', { name, skills: props.skill ? [props.skill] : [] })
  if (created) {
    if (!props.skill) draft.value.push(created[0].id)
    query.value = ''
  }
}
</script>

<template>
  <div class="chips" @click.stop @keydown.stop>
    <span v-for="tag in tags.slice(0,skill ? 2 : undefined)" :key="tag.id" :style="tagStyle(tag.color)" :title="tag.name">{{ tag.name }}</span>
    <span v-if="skill && tags.length > 2" :title="tags.slice(2).map(tag => tag.name).join(', ')">+{{ tags.length - 2 }}</span>
    <n-popover v-if="catalog.editable" trigger="click" placement="bottom-start" :width="270" @update:show="query = ''">
      <template #trigger><button class="trigger" type="button">＋ {{ t('skillTags.tag') }}</button></template>
      <div @click.stop @keydown.stop>
        <n-input v-model:value="query" clearable :maxlength="40" :placeholder="t('skillTags.search')" />
        <n-virtual-list :key="query" :items="matches" key-field="id" :item-size="36" :style="{ height: Math.min(matches.length * 36, 216) + 'px' }">
          <template #default="{ item }">
            <div :key="item.id" class="option">
              <n-checkbox :disabled="busy" :checked="selected.has(item.id)" @update:checked="toggle(item.id)">
                <span :style="{ color: tagStyle(item.color).color }">{{ item.name }}</span>
              </n-checkbox>
            </div>
          </template>
        </n-virtual-list>
        <n-button v-if="query.trim() && !matches.some(tag => tag.name.toLowerCase() === query.trim().toLowerCase())" text type="primary" :disabled="busy || !query.trim()" @click="create">＋ {{ t('skillTags.new') }}</n-button>
      </div>
    </n-popover>
  </div>
</template>
<style scoped>
.chips { display:flex; flex-wrap:wrap; gap:5px; align-items:center; max-width:100% }
.chips span, .trigger { border:0; border-radius:6px; padding:2px 7px; font-size:12px; color:#52647e; background:#f1f5f9; max-width:140px; overflow:hidden; white-space:nowrap; text-overflow:ellipsis }
.trigger { cursor:pointer; border:1px dashed #cbd5e1; background:transparent }
.trigger:hover { color:#2563eb; border-color:currentColor }
.option { height:36px; display:flex; align-items:center; white-space:nowrap; overflow:hidden }
</style>
