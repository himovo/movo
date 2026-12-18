<template>
  <n-modal :show="show" preset="card" :title="t('graph.edit')" style="width:min(540px,calc(100vw - 32px))" @update:show="value => { if (!value) emit('close'); }">
    <n-space vertical :size="18">
      <section><strong>{{ t('graph.rename') }}</strong><n-input v-model:value="title" :placeholder="t('graph.name')" /><n-button size="small" :disabled="!title.trim() || busy" @click="saveRename"><template #icon><n-icon><SaveOutline /></n-icon></template>{{ t('wiki.save') }}</n-button></section>
      <section><strong>{{ t('graph.merge') }}</strong><p>{{ t('graph.mergeHelp') }}</p><n-select v-model:value="targetId" :options="mergeOptions" filterable remote :loading="searching" :placeholder="t('graph.mergeTarget')" @search="searchTargets" /><n-button size="small" :disabled="!targetId || busy" @click="saveMerge"><template #icon><n-icon><GitMergeOutline /></n-icon></template>{{ t('graph.mergeAction') }}</n-button></section>
      <section><strong>{{ t('graph.split') }}</strong><p>{{ t('graph.splitHelp') }}</p><n-select v-model:value="documentId" :options="sourceOptions" :placeholder="t('graph.sourceDocument')" /><n-input v-model:value="splitTitle" :placeholder="t('graph.newName')" /><n-button size="small" :disabled="!documentId || !splitTitle.trim() || busy" @click="saveSplit"><template #icon><n-icon><GitBranchOutline /></n-icon></template>{{ t('graph.splitAction') }}</n-button></section>
    </n-space>
  </n-modal>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue';
import { NButton, NIcon, NInput, NModal, NSelect, NSpace, useMessage } from 'naive-ui';
import { GitBranchOutline, GitMergeOutline, SaveOutline } from '@vicons/ionicons5';
import { fetchGraph, mergeGraphEntities, renameGraphEntity, splitGraphEntity, type GraphNode } from '@/api/knowledge-graph';
import { t } from '@/composables/i18n';

const props = defineProps<{ show: boolean; node?: GraphNode; nodes: GraphNode[] }>();
const emit = defineEmits<{ close: []; saved: [] }>();
const message = useMessage();
const busy = ref(false);
const title = ref('');
const targetId = ref<string | null>(null);
const documentId = ref<string | null>(null);
const splitTitle = ref('');
const searching = ref(false);
const mergeOptions = ref<Array<{ label: string; value: string }>>([]);
let searchVersion = 0;
watch(() => props.node, value => {
  title.value = value?.title || ''; targetId.value = null; documentId.value = null; splitTitle.value = '';
  mergeOptions.value = props.nodes.filter(item => item.kind === value?.kind && item.id !== value?.id)
    .map(item => ({ label: item.title, value: item.id }));
});
const sourceOptions = ref<Array<{ value: string; label: string }>>([]);
watch(() => props.node, value => {
  sourceOptions.value = (value?.sources || []).map(item => ({ value: item.documentId, label: item.documentTitle }));
});
async function searchTargets(query: string) {
  const version = ++searchVersion;
  if (!query.trim()) return;
  searching.value = true;
  try {
    const result = await fetchGraph({ query: query.trim(), limit: 100 });
    if (version === searchVersion) mergeOptions.value = result.nodes
      .filter(item => item.kind === props.node?.kind && item.id !== props.node?.id)
      .map(item => ({ label: item.title, value: item.id }));
  } catch { if (version === searchVersion) mergeOptions.value = []; }
  finally { if (version === searchVersion) searching.value = false; }
}
async function perform(action: () => Promise<void>) {
  busy.value = true;
  try { await action(); emit('saved'); emit('close'); message.success(t('graph.saved')); }
  catch { message.error(t('graph.editFailed')); }
  finally { busy.value = false; }
}
function saveRename() { if (props.node && title.value.trim()) void perform(() => renameGraphEntity(props.node!.id, title.value.trim())); }
function saveMerge() { if (props.node && targetId.value) void perform(() => mergeGraphEntities(props.node!.id, targetId.value!)); }
function saveSplit() { if (props.node && documentId.value && splitTitle.value.trim()) void perform(() => splitGraphEntity(props.node!.id, documentId.value!, splitTitle.value.trim())); }
</script>

<style scoped>
section { display: flex; flex-direction: column; align-items: flex-start; gap: 9px; padding-bottom: 16px; border-bottom: 1px solid #edf0f6; }
section:last-child { border-bottom: 0; }
section strong { font-size: 14px; }
section p { margin: 0; color: #758198; font-size: 12px; }
section .n-input, section .n-select { width: 100%; }
</style>
