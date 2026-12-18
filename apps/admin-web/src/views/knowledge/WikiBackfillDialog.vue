<template>
  <n-modal :show="show" preset="card" :title="t(mode === 'graph' ? 'graph.backfill' : 'wiki.backfill')" style="width: min(1100px, calc(100vw - 48px)); max-height: calc(100vh - 32px); overflow: auto" @update:show="onVisibilityChange">
    <p class="backfill-help">{{ t(mode === 'graph' ? 'graph.backfillHelp' : 'wiki.backfillHelp') }}</p>
    <div class="backfill-workspace">
      <aside class="backfill-directories">
        <div class="backfill-panel-heading">{{ t('wiki.directoryFilter') }}</div>
        <n-input v-model:value="directorySearch" clearable size="small" :placeholder="t('wiki.searchDirectories')" class="backfill-directory-search" />
        <n-tree :data="directoryOptions" :selected-keys="[directoryId]" v-model:expanded-keys="expandedDirectoryKeys" block-line @update:selected-keys="onDirectorySelected" />
        <n-empty v-if="directorySearch.trim() && !directoryOptions[0]?.children?.length" :description="t('wiki.noMatchingDirectories')" />
      </aside>
      <section class="backfill-documents">
        <n-input v-model:value="search" clearable :placeholder="t('wiki.searchDocuments')" />
        <div class="backfill-toolbar">
          <span>{{ t('wiki.documentResults', { count: total }) }} · {{ t('wiki.selectedDocuments', { count: selectedIds.length }) }}</span>
          <div class="backfill-tools">
            <n-button text type="primary" :disabled="!items.length" @click="selectVisible">{{ t('wiki.selectVisible') }}</n-button>
            <n-button text :disabled="!selectedIds.length" @click="selectedIds = []">{{ t('wiki.clearSelected') }}</n-button>
          </div>
        </div>
        <div class="backfill-list">
          <div v-if="loading" class="backfill-list-state"><n-spin size="small" /></div>
          <n-empty v-else-if="!items.length" class="backfill-list-state" :description="t('wiki.noMatchingDocuments')" />
          <div v-for="doc in items" v-else :key="doc.id" class="backfill-row">
            <n-checkbox :checked="selectedIds.includes(doc.id)" :disabled="selectedIds.length >= 100 && !selectedIds.includes(doc.id)" @update:checked="checked => toggleDocument(doc.id, checked)">
              <span class="backfill-name">{{ doc.name }}</span>
            </n-checkbox>
            <div class="backfill-meta">
              <span>{{ directoryNames[doc.directoryId] || t('wiki.unassignedDirectory') }}</span>
              <span>{{ t(`wiki.status.${doc.status}`) }}</span>
            </div>
          </div>
        </div>
        <n-pagination v-if="total > pageSize" v-model:page="page" class="backfill-pagination" :page-count="Math.ceil(total / pageSize)" size="small" />
      </section>
    </div>
    <div class="backfill-footer">
      <n-button @click="emit('close')">{{ t('wiki.cancel') }}</n-button>
      <n-button type="primary" :disabled="!enabled || !selectedIds.length" :loading="building" @click="submit"><template #icon><n-icon><component :is="mode === 'graph' ? GitNetworkOutline : CloudUploadOutline" /></n-icon></template>{{ t(mode === 'graph' ? 'graph.buildSelected' : 'wiki.buildSelected') }}</n-button>
    </div>
  </n-modal>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { NButton, NCheckbox, NEmpty, NIcon, NInput, NModal, NPagination, NSpin, NTree, useMessage, type TreeOption } from 'naive-ui';
import { CloudUploadOutline, GitNetworkOutline } from '@vicons/ionicons5';
import { fetchDirectoryTree, type KnowledgeDirectoryNode } from '@/api/knowledge-directories';
import { backfillWiki, fetchWikiBackfillCandidates, type WikiBackfillDocument } from '@/api/knowledge-wiki';
import { backfillGraph, fetchGraphBackfillCandidates } from '@/api/knowledge-graph';
import { t } from '@/composables/i18n';

const props = withDefaults(defineProps<{ show: boolean; enabled: boolean; mode?: 'wiki' | 'graph' }>(), { mode: 'wiki' });
const emit = defineEmits<{ close: []; submitted: [] }>();
const message = useMessage();
const pageSize = 20;
const directories = ref<KnowledgeDirectoryNode[]>([]);
const directoryId = ref('__all__');
const directorySearch = ref('');
const expandedDirectoryKeys = ref<Array<string | number>>(['__all__']);
const search = ref('');
const page = ref(1);
const items = ref<WikiBackfillDocument[]>([]);
const total = ref(0);
const selectedIds = ref<string[]>([]);
const loading = ref(false);
const building = ref(false);
let requestId = 0;
let searchTimer: number | undefined;

const directoryOptions = computed<TreeOption[]>(() => [{
  label: t('wiki.allDirectories'), key: '__all__',
  children: [
    ...(t('wiki.unassignedDirectory').toLocaleLowerCase().includes(directorySearch.value.trim().toLocaleLowerCase()) ? [{ label: t('wiki.unassignedDirectory'), key: '__unassigned__' }] : []),
    ...toDirectoryOptions(directories.value, directorySearch.value.trim().toLocaleLowerCase()),
  ],
}]);
const directoryNames = computed(() => {
  const names: Record<string, string> = {};
  const visit = (nodes: KnowledgeDirectoryNode[], parents: string[] = []) => {
    for (const node of nodes) {
      const path = [...parents, node.name];
      names[node.id] = path.join(' / ');
      visit(node.children || [], path);
    }
  };
  visit(directories.value);
  return names;
});

function toDirectoryOptions(nodes: KnowledgeDirectoryNode[], query = ''): TreeOption[] {
  return nodes.flatMap(node => {
    const matches = node.name.toLocaleLowerCase().includes(query);
    const children = toDirectoryOptions(node.children || [], matches ? '' : query);
    return matches || children.length ? [{ label: node.name, key: node.id, children }] : [];
  });
}
function onDirectorySelected(keys: Array<string | number>) { directoryId.value = String(keys[0] || '__all__'); }
watch(directorySearch, value => {
  if (!value.trim()) { expandedDirectoryKeys.value = ['__all__']; return; }
  const keys = new Set<string | number>(['__all__']);
  const query = value.trim().toLocaleLowerCase();
  const visit = (nodes: KnowledgeDirectoryNode[], ancestors: string[]) => {
    for (const node of nodes) {
      if (node.name.toLocaleLowerCase().includes(query)) ancestors.forEach(key => keys.add(key));
      else visit(node.children || [], [...ancestors, node.id]);
    }
  };
  visit(directories.value, []);
  expandedDirectoryKeys.value = [...keys];
});

watch(() => props.show, async open => {
  if (!open) {
    requestId += 1;
    if (searchTimer) window.clearTimeout(searchTimer);
    selectedIds.value = [];
    return;
  }
  search.value = '';
  directoryId.value = '__all__';
  directorySearch.value = '';
  expandedDirectoryKeys.value = ['__all__'];
  page.value = 1;
  try { directories.value = await fetchDirectoryTree(); }
  catch { message.error(t('wiki.loadingFailed')); }
  if (!props.show) return;
  await load();
});
watch(search, () => {
  if (!props.show) return;
  page.value = 1;
  requestId += 1;
  loading.value = true;
  if (searchTimer) window.clearTimeout(searchTimer);
  searchTimer = window.setTimeout(() => { void load(); }, 250);
});
watch(directoryId, () => { if (props.show) { page.value = 1; void load(); } });
watch(page, () => { if (props.show) void load(); });
onUnmounted(() => { requestId += 1; if (searchTimer) window.clearTimeout(searchTimer); });

function onVisibilityChange(value: boolean) { if (!value) emit('close'); }
async function load() {
  const current = ++requestId;
  loading.value = true;
  try {
    const params = { query: search.value.trim(), directoryId: directoryId.value === '__all__' ? '' : directoryId.value, page: page.value, pageSize };
    const result = props.mode === 'graph' ? await fetchGraphBackfillCandidates(params) : await fetchWikiBackfillCandidates(params);
    if (current !== requestId) return;
    items.value = result.items.map(item => ({ ...item, pageCount: 'pageCount' in item ? item.pageCount : 0 }));
    total.value = result.total;
  } catch {
    if (current === requestId) { items.value = []; total.value = 0; message.error(t('wiki.loadingFailed')); }
  } finally { if (current === requestId) loading.value = false; }
}
function toggleDocument(id: string, checked: boolean) {
  if (checked && !selectedIds.value.includes(id) && selectedIds.value.length < 100) selectedIds.value = [...selectedIds.value, id];
  if (!checked) selectedIds.value = selectedIds.value.filter(value => value !== id);
}
function selectVisible() {
  const remaining = 100 - selectedIds.value.length;
  const additional = items.value.map(item => item.id).filter(id => !selectedIds.value.includes(id));
  selectedIds.value = [...selectedIds.value, ...additional.slice(0, remaining)];
  if (additional.length > remaining) message.warning(t('wiki.selectionLimit'));
}
async function submit() {
  if (!selectedIds.value.length || building.value) return;
  building.value = true;
  try {
    const result = props.mode === 'graph' ? await backfillGraph(selectedIds.value) : await backfillWiki(selectedIds.value);
    const failed = result.jobs.filter(item => item.status === 'failed');
    const queued = result.jobs.filter(item => item.status === 'queued');
    if (queued.length) { emit('submitted'); message.success(t('wiki.queued')); }
    if (failed.length) {
      selectedIds.value = failed.map(item => item.documentId);
      message.error(`${t('wiki.failed')}: ${failed.map(item => item.documentId).join(', ')}`);
    } else if (queued.length) emit('close');
    else message.error(t('wiki.noEligibleDocuments'));
  } catch { message.error(t('wiki.failed')); }
  finally { building.value = false; }
}
</script>

<style scoped>
.backfill-help { margin: 0 0 16px; color: #687385; }
.backfill-workspace { display: grid; grid-template-columns: minmax(240px, 310px) minmax(0, 1fr); gap: 16px; height: min(64vh, 610px); min-height: 330px; }
.backfill-directories { min-width: 0; overflow: auto; padding: 12px; border: 1px solid #e7eaf0; border-radius: 8px; }
.backfill-directories :deep(.n-tree) { min-width: max-content; }
.backfill-panel-heading { padding: 0 4px 10px; color: #677487; font-size: 12px; font-weight: 600; }
.backfill-directory-search { margin-bottom: 10px; }
.backfill-documents { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
.backfill-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 16px 0 9px; color: #7d8797; font-size: 12px; }
.backfill-tools { display: flex; flex-wrap: wrap; gap: 12px; }
.backfill-list { flex: 1; min-height: 0; overflow-y: auto; border: 1px solid #e7eaf0; border-radius: 8px; }
.backfill-list-state { display: flex; align-items: center; justify-content: center; min-height: 160px; }
.backfill-row { padding: 10px 14px; border-bottom: 1px solid #edf0f4; }
.backfill-row:last-child { border-bottom: 0; }
.backfill-name { overflow-wrap: anywhere; }
.backfill-meta { display: flex; flex-wrap: wrap; gap: 12px; padding: 4px 0 0 26px; color: #8a94a3; font-size: 12px; }
.backfill-pagination { display: flex; justify-content: center; padding-top: 14px; }
.backfill-footer { display: flex; justify-content: flex-end; gap: 8px; padding-top: 18px; }
@media (max-width: 700px) { .backfill-workspace { grid-template-columns: 1fr; grid-template-rows: minmax(120px, 24vh) minmax(260px, 1fr); height: min(75vh, 700px); } .backfill-toolbar { align-items: flex-start; flex-direction: column; } }
</style>
