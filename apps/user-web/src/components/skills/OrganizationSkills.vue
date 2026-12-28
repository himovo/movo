<script setup lang="ts">
import { NButton, NEmpty, NInput, NSelect, NSpace } from 'naive-ui'
import { tagStyle } from '../../skillTagColors'
import { ref, watch } from 'vue'
import { fetchSelectableSkills, type SelectableSkillItem, type SkillTag } from '../../api/skills'
import { t } from '../../composables/i18n'

const props = defineProps<{ userId: string | null; mainId: string; types: { label: string; value: string }[] }>()
const rows = ref<SelectableSkillItem[]>([])
const tags = ref<SkillTag[]>([])
const tagId = ref<string[]>([])
const skillType = ref<string | null>(null)
const keyword = ref('')
const cursor = ref('')
const loading = ref(false)
const failed = ref(false)
let sequence = 0
async function load() {
  if (!props.userId) return
  const request = ++sequence
  loading.value = true
  failed.value = false
  try {
    const page = await fetchSelectableSkills({
      userId: props.userId, mainId: props.mainId, scope: 'organization', limit: 50,
      keyword: keyword.value.trim(), tagId: tagId.value.join(',') || undefined,
      skillType: skillType.value || undefined, cursor: cursor.value,
    })
    if (sequence !== request) return
    tags.value = page.businessTags || []
    const valid = tagId.value.filter(id => tags.value.some(tag => tag.id === id))
    if (valid.length !== tagId.value.length) {
      tagId.value = valid
      return
    }
    rows.value.push(...page.items)
    cursor.value = page.nextCursor
  } catch {
    if (sequence === request) failed.value = true
  } finally {
    if (sequence === request) loading.value = false
  }
}
watch([() => props.mainId, () => props.userId], () => {
  tags.value = []
  tagId.value = []
})
watch([keyword, tagId, skillType, () => props.mainId, () => props.userId], (_, __, cleanup) => {
  rows.value = []
  cursor.value = ''
  failed.value = false
  loading.value = !!props.userId
  const timer = setTimeout(load, keyword.value ? 220 : 0)
  cleanup(() => { sequence++; clearTimeout(timer) })
}, { immediate: true })
</script>

<template>
  <div class="org-skills">
    <n-space>
      <n-input v-model:value="keyword" clearable :placeholder="t('skillTags.search')" />
      <n-select v-model:value="skillType" clearable style="width:170px" :options="types" :placeholder="t('skillTags.types')" />
      <n-select v-if="tags.length" v-model:value="tagId" multiple :max-tag-count="1" filterable clearable style="width:180px" :options="tags.map(tag => ({ label: tag.name, value: tag.id }))" :placeholder="t('skillTags.filter')" />
    </n-space>
    <div class="cards">
      <article v-for="row in rows" :key="row.id">
        <small>{{ types.find(type => type.value === row.type)?.label }} {{ row.available === false ? t('skillTags.unavailable') : '' }}</small>
        <h3>{{ row.name }}</h3>
        <p>{{ row.description || row.scenario }}</p>
        <button v-for="tag in row.businessTags" :key="tag.id" :style="tagStyle(tag.color)" @click="tagId = [tag.id]">{{ tag.name }}</button>
      </article>
    </div>
    <p v-if="loading" role="status">{{ t('skillTags.loading') }}</p>
    <n-button v-else-if="failed || cursor" @click="load">{{ t(failed ? 'skillTags.retry' : 'skillTags.more') }}</n-button>
    <n-empty v-else-if="!rows.length" :description="t('skillTags.empty')" />
  </div>
</template>

<style scoped>
.org-skills { width: 100%; padding: 4px 0 16px }
.cards { display: grid; grid-template-columns: repeat(auto-fill,minmax(min(280px,100%),1fr)); gap: 14px; margin: 18px 0 }
article { padding: 18px; border: 1px solid #e2e8f0; border-radius: 14px; overflow-wrap: anywhere }
h3 { margin: 5px 0; font-size: 16px; font-weight: 650 }
small, p { color: #64748b }
button { cursor: pointer; margin: 10px 6px 0 0; padding: 3px 9px; color: #2459e8; background: #edf3ff; border-radius: 8px; font-size: 12px }
</style>
