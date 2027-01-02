<script setup lang="ts">
import { brandLabel } from '../../product/displayName'
import MemoryLabel from './MemoryLabel.vue'
import productUiExtension from "@movo-product-extension"
import { computed, ref, onMounted } from 'vue'
import { NButton, NInput, NSwitch, NPopconfirm, NSpin } from 'naive-ui'
import { createApiClient } from '../../api/client'
import { getLocale } from '../../composables/i18n'
import { labels } from '../../locales/memory'

type State = { enabled: boolean; version: number; summary: string }
type Action = 'enable' | 'disable' | 'summary' | 'clear'
const api = createApiClient({ baseURL: '/askai-api/api', timeout: 10000 })
const l = computed(() => labels[getLocale()])
const state = ref<State>()
const busy = ref(false)
const error = ref<'error'|'conflict'>()
const editing = ref(false)
const draft = ref('')

async function sync(action?: Action) {
  if (busy.value) return
  busy.value = true
  error.value = undefined
  try {
    if (action) {
      const result = await api.post<State>('/memory', {
        action, version: state.value?.version, content: action === 'summary' ? draft.value : '',
      })
      state.value = result.data
    } else {
      state.value = (await api.get<State>('/memory')).data
    }
    editing.value = false
    draft.value = ''
  } catch (e: any) {
    error.value = e.response?.status === 409 ? 'conflict' : 'error'
  } finally { busy.value = false }
}
onMounted(() => sync())
</script>

<template>
  <section class="memory">
    <h3>{{ l.title }}</h3>
    <div v-if="error" role="alert" class="row">
      {{ l[error] }} <NButton size="small" @click="sync()">{{ l.refresh }}</NButton>
    </div>
    <NSpin v-if="!state && busy" size="small" />
    <template v-if="state">
      <div class="row">
        <div><MemoryLabel kind="personal">{{ l.enabled }}</MemoryLabel><p>{{ l.hint }}</p></div>
        <NSwitch :value="state.enabled" :disabled="busy || editing" :aria-label="l.enabled"
          @update:value="v => sync(v ? 'enable' : 'disable')" />
      </div>
      <div class="row">
        <div><MemoryLabel kind="summary">{{ l.summary }}</MemoryLabel><p>{{ editing ? l.help : brandLabel(l.description) }}</p></div>
        <NButton v-if="!editing" secondary :disabled="busy" @click="draft = state.summary; editing = true">{{ l.manage }}</NButton>
      </div>
      <div v-if="editing" class="editor">
        <NInput v-model:value="draft" type="textarea" :aria-label="l.summary" :rows="7" :disabled="busy" :placeholder="l.content" />
        <div class="actions">
          <NButton :disabled="busy" @click="editing = false; draft = ''">{{ l.cancel }}</NButton>
          <NButton type="primary" :loading="busy" :disabled="!draft.trim() || draft === state.summary" @click="sync('summary')">{{ l.save }}</NButton>
        </div>
      </div>
      <div class="row">
        <div><MemoryLabel kind="clear">{{ l.clear }}</MemoryLabel><p>{{ l.remove }}</p></div>
        <NPopconfirm @positive-click="sync('clear')">
          <template #trigger><NButton secondary type="error" :disabled="busy || editing || !state.summary">{{ l.delete }}</NButton></template>
          {{ l.confirm }}
        </NPopconfirm>
      </div>
    </template>
    <component :is="productUiExtension.memoryPanel" v-if="productUiExtension.memoryPanel" />
  </section>
</template>

<style scoped>
.memory { font-size: 14px; padding: 4px 0; }
h3 { font-size: 16px; font-weight: 600; margin: 0 0 4px; }
.row { display:flex; align-items:center; justify-content:space-between; gap:24px; padding:18px 0; }
.row + .row, .editor + .row { border-top:1px solid rgba(128,144,165,.22); }
p { margin:5px 0 0; opacity:.7; font-size:13px; line-height:1.65; }
.actions { display:flex; justify-content:flex-end; gap:8px; margin:10px 0 16px; }
</style>
