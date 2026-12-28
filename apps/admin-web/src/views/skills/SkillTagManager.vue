<script setup lang="ts">
import { computed, ref } from 'vue'
import { NVirtualList } from 'naive-ui'
import { t } from '@/composables/i18n'
import { colors, tagStyle } from '@/skillTagColors'
import type { SkillItem } from '@/api/skills'
import { useTagState, type Tag } from './useSkillTags'
import SkillTagMembers from './SkillTagMembers.vue'

defineProps<{ skills: SkillItem[]; types: {label:string;value:string}[] }>()
const { catalog, managing, busy, change } = useTagState()
const query = ref('')
const active = ref<Tag>()
const members = ref<InstanceType<typeof SkillTagMembers>>()
const editor = ref<{id:string; name:string; color:string; revision:number}>()
const dragging = ref('')
const over = ref('')
const matches = computed(() => catalog.value.tags.filter(tag => tag.name.toLowerCase().includes(query.value.trim().toLowerCase())))
const menu = computed(() => ['members','edit','top','up','down','remove'].map(key => ({ key, label:t('skillTags.'+key) })))
function edit(tag?: Tag) {
  editor.value = { id: tag?.id || '', name: tag?.name || '', color: tag?.color || 'blue', revision: catalog.value.revision }
}
async function save() {
  if (!editor.value) return
  const { id, name, color, revision } = editor.value
  if (await change(id ? 'edit' : 'create', { ids: id ? [id] : [], name, color }, revision)) {
    editor.value = undefined
    query.value = ''
  }
}
function move(id:string, to:number) {
  const ids = catalog.value.tags.map(tag => tag.id)
  const from = ids.indexOf(id)
  if (from < 0 || from === to || to < 0 || to >= ids.length) return
  ids.splice(from,1)
  ids.splice(to,0,id)
  void change('order',{ ids })
}
function action(key:string, tag:Tag) {
  const i = catalog.value.tags.indexOf(tag)
  if (key === 'members') active.value = tag
  else if (key === 'edit') edit(tag)
  else if (key === 'remove') {
    if (window.confirm(t('skillTags.confirm',{ name:tag.name,n:tag.skillIds.length }))) void change('delete',{ ids:[tag.id] })
  } else move(tag.id,key === 'top' ? 0 : i + (key === 'up' ? -1 : 1))
}
function close() {
  if (busy.value || (members.value && !members.value.canLeave())) return
  if (editor.value && !window.confirm(t('skillTags.discard'))) return
  managing.value = false
}
</script>
<template>
  <n-drawer show width="min(560px, 100vw)" @update:show="close">
    <n-drawer-content :title="t('skillTags.manage')" closable>
      <SkillTagMembers v-if="active" ref="members" :tag="active" :skills="skills" :types="types" @back="active = undefined" />
      <template v-else>
        <div class="tools">
          <n-input v-model:value="query" clearable :placeholder="t('skillTags.search')" />
          <n-button type="primary" :disabled="busy || !!editor" @click="edit()">＋ {{ t('skillTags.new') }}</n-button>
        </div>
        <div v-if="editor" class="editor">
          <n-input v-model:value="editor.name" autofocus :maxlength="40" :placeholder="t('skillTags.name')" @keydown.enter.prevent="!$event.isComposing && editor.name.trim() && save()" />
          <div class="tools">
            <button v-for="(color,key) in colors" :key="key" class="swatch" :aria-label="t('skillTags.'+key)" :aria-pressed="editor.color === key" :style="{ background:color }" @click="editor.color = key" />
            <n-button size="small" :disabled="busy" @click="editor = undefined">{{ t('skillTags.cancel') }}</n-button>
            <n-button type="primary" size="small" :loading="busy" :disabled="!editor.name.trim()" @click="save">{{ t('skillTags.save') }}</n-button>
          </div>
        </div>
        <p>{{ t('skillTags.total',{ n:matches.length }) }}</p>
        <n-empty v-if="!matches.length" :description="t(query ? 'skillTags.none' : 'skillTags.empty')" />
        <n-virtual-list v-else :key="query" :items="matches" key-field="id" :item-size="54" :style="{height:editor ? 'calc(100dvh - 330px)' : 'calc(100dvh - 205px)',minHeight:'162px'}">
          <template #default="{ item }">
            <div :key="item.id" class="row" :class="{ over:over === item.id }" :inert="busy || !!editor"
              @dragover.prevent="over = item.id" @drop.prevent="move(dragging,catalog.tags.indexOf(item)); dragging = over = ''">
              <span v-if="!query" draggable="true" class="handle" :title="t('skillTags.drag')" @dragstart="dragging = item.id; $event.dataTransfer?.setData('text/plain',item.id)" @dragend="dragging = over = ''">⠿</span>
              <i :style="{ background:tagStyle(item.color).color }" />
              <button class="label" :title="item.name" @click="edit(item)">{{ item.name }}</button>
              <button class="count" @click="active = item">{{ t('skillTags.count',{ n:item.skillIds.length }) }}</button>
              <n-dropdown trigger="click" :options="menu" @select="(key:string) => action(key,item)">
                <n-button quaternary size="small" :aria-label="t('skillTags.more')">•••</n-button>
              </n-dropdown>
            </div>
          </template>
        </n-virtual-list>
      </template>
    </n-drawer-content>
  </n-drawer>
</template>
<style scoped>
.tools,.row { display:flex; align-items:center; gap:12px }
.row { box-sizing:border-box; height:54px; border-bottom:1px solid #edf1f6 }
.row:hover { background:#f8faff }
.row.over { border-top:2px solid #4169fa }
.editor { margin-top:12px; padding:14px; background:#f3f7ff; border-radius:12px }
.editor .tools { margin-top:12px; flex-wrap:wrap }
.handle,p { color:#8190a5 }
.handle { font-size:20px; cursor:grab }
.label,.count,.swatch { background:none; border:0; cursor:pointer; padding:0 }
.label { flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; text-align:left; font-weight:600 }
.count { color:#52647e }
.label:hover,.count:hover { color:#2459e8 }
i,.swatch { width:10px; height:10px; border-radius:50% }
.swatch { width:20px; height:20px }
.swatch[aria-pressed=true] { outline:2px solid #42597b; outline-offset:2px }
</style>
