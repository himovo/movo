<template>
  <div class="tree-panel">
    <n-input v-if="nodes.length" v-model:value="query" :placeholder="t('wiki.search')" clearable />
    <div v-if="nodes.length" class="tree-actions">
      <n-button size="small" text @click="openCreate(null)"><template #icon><n-icon><AddOutline /></n-icon></template>{{ t('wiki.newCategory') }}</n-button>
      <n-button size="small" text @click="showOrganize = true"><template #icon><n-icon><GitNetworkOutline /></n-icon></template>{{ t('wiki.organizeExisting') }}</n-button>
    </div>
    <div v-if="unreadCount" class="tree-unread-toolbar">
      <span>{{ t('wiki.unreadCount').replace('{count}', String(unreadCount)) }}</span>
      <n-button size="tiny" text type="primary" :loading="batchReading" @click="markAllRead"><template #icon><n-icon><CheckmarkDoneOutline /></n-icon></template>{{ t('wiki.markAllRead') }}</n-button>
    </div>
    <div class="tree-scroll">
      <div v-for="row in visibleRows" :key="row.node.id" class="tree-row" :class="{ active: row.node.pageId === selectedPageId }" :style="{ paddingLeft: `${row.depth * 18 + 6}px` }">
        <button class="tree-chevron" :class="{ hidden: !row.hasChildren }" :aria-label="t('wiki.toggleBranch')" :aria-expanded="row.hasChildren ? expanded.has(row.node.id) : undefined" :disabled="!row.hasChildren" @click="toggle(row.node.id)"><n-icon :size="15"><ChevronDownOutline v-if="expanded.has(row.node.id)" /><ChevronForwardOutline v-else /></n-icon></button>
        <span class="tree-kind" :class="row.node.kind"><n-icon :size="17"><FolderOpenOutline v-if="row.node.kind === 'category' && expanded.has(row.node.id)" /><FolderOutline v-else-if="row.node.kind === 'category'" /><CubeOutline v-else-if="row.node.kind === 'entity'" /><BulbOutline v-else /></n-icon></span>
        <button class="tree-title" :title="row.node.title" @click="select(row.node)">{{ row.node.title }}</button>
        <span v-if="hasUnreadInBranch(row.node.id)" class="tree-unread" :title="t('wiki.unread')" :aria-label="t('wiki.unread')"></span>
        <button class="tree-menu" :aria-label="t('wiki.nodeActions')" @click="openEdit(row.node)"><n-icon :size="18"><EllipsisHorizontalOutline /></n-icon></button>
      </div>
      <p v-if="!loading && !visibleRows.length" class="tree-empty admin-centered-state">{{ t(nodes.length ? 'wiki.noSearchResults' : 'wiki.emptySidebar') }}</p>
    </div>
    <n-modal v-model:show="showEditor" preset="card" :title="editorMode === 'create' ? t('wiki.newCategory') : t('wiki.nodeActions')" style="max-width: 520px">
      <n-space vertical size="large">
        <div v-if="editorMode === 'create' || draft.kind === 'category'">
          <div class="field-label">{{ t('wiki.nodeTitle') }}</div>
          <n-input v-model:value="draft.title" maxlength="250" />
        </div>
        <div>
          <div class="field-label">{{ t('wiki.parentNode') }}</div>
          <n-select v-model:value="draft.parentId" :options="parentOptions" filterable />
        </div>
        <div v-if="editorMode === 'edit'">
          <div class="field-label">{{ t('wiki.parentRelation') }}</div>
          <n-select v-model:value="draft.relationKind" :options="relationOptions" />
        </div>
        <div v-if="editorMode === 'edit'">
          <div class="field-label">{{ t('wiki.sortOrder') }}</div>
          <n-input-number v-model:value="draft.sortOrder" :min="0" :precision="0" />
        </div>
        <n-space justify="space-between">
          <n-button v-if="editorMode === 'edit'" @click="openCreate(draft.id)">{{ t('wiki.addChildCategory') }}</n-button>
          <n-space>
            <n-button v-if="editorMode === 'edit' && draft.kind === 'category'" type="error" secondary @click="removeCategory">{{ t('wiki.deleteCategory') }}</n-button>
            <n-button @click="showEditor = false">{{ t('wiki.cancel') }}</n-button>
            <n-button type="primary" :loading="saving" @click="save">{{ t('wiki.saveNode') }}</n-button>
          </n-space>
        </n-space>
      </n-space>
    </n-modal>
    <WikiTreeOrganizeDialog :show="showOrganize" @close="showOrganize = false" @completed="load" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { NButton, NIcon, NInput, NInputNumber, NModal, NSelect, NSpace, useMessage } from 'naive-ui';
import { AddOutline, BulbOutline, CheckmarkDoneOutline, ChevronDownOutline, ChevronForwardOutline, CubeOutline, EllipsisHorizontalOutline, FolderOpenOutline, FolderOutline, GitNetworkOutline } from '@vicons/ionicons5';
import { t } from '@/composables/i18n';
import { createWikiCategory, deleteWikiCategory, fetchWikiTree, markAllWikiTreeNodesRead, markWikiTreeNodeRead, updateWikiNode, type WikiTreeNode } from '@/api/knowledge-wiki';
import WikiTreeOrganizeDialog from './WikiTreeOrganizeDialog.vue';

const props = defineProps<{ selectedPageId: string | null }>();
const emit = defineEmits<{ select: [pageId: string, userInitiated: boolean]; loaded: [nodes: WikiTreeNode[]] }>();
const message = useMessage();
const nodes = ref<WikiTreeNode[]>([]);
const query = ref('');
const expanded = ref(new Set<string>());
const showEditor = ref(false);
const editorMode = ref<'create' | 'edit'>('create');
const saving = ref(false);
const showOrganize = ref(false);
const batchReading = ref(false);
const loading = ref(true);
const draft = ref<{ id: string; kind: WikiTreeNode['kind']; title: string; parentId: string; relationKind: WikiTreeNode['relationKind']; sortOrder: number }>({ id: '', kind: 'category', title: '', parentId: '', relationKind: 'navigation', sortOrder: 0 });

const byParent = computed(() => {
  const map = new Map<string, WikiTreeNode[]>();
  for (const node of nodes.value) {
    const key = node.parentId || '';
    const list = map.get(key) || [];
    list.push(node);
    map.set(key, list);
  }
  for (const list of map.values()) list.sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title));
  return map;
});
const unreadBranchIds = computed(() => {
  const byId = new Map(nodes.value.map(node => [node.id, node]));
  const result = new Set<string>();
  for (const node of nodes.value) {
    if (!node.unread) continue;
    let current: WikiTreeNode | undefined = node;
    const seen = new Set<string>();
    while (current && !seen.has(current.id)) {
      result.add(current.id);
      seen.add(current.id);
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
  }
  return result;
});
const unreadCount = computed(() => nodes.value.filter(node => node.unread).length);
function hasUnreadInBranch(id: string) { return unreadBranchIds.value.has(id); }
const visibleRows = computed(() => {
  const result: Array<{ node: WikiTreeNode; depth: number; hasChildren: boolean }> = [];
  const filter = query.value.trim().toLocaleLowerCase();
  const matches = new Set<string>();
  if (filter) {
    const byId = new Map(nodes.value.map(node => [node.id, node]));
    for (const node of nodes.value) {
      if (!`${node.title} ${node.description}`.toLocaleLowerCase().includes(filter)) continue;
      let current: WikiTreeNode | undefined = node;
      while (current && !matches.has(current.id)) { matches.add(current.id); current = current.parentId ? byId.get(current.parentId) : undefined; }
    }
  }
  const visit = (parentId: string, depth: number, seen: Set<string>) => {
    for (const node of byParent.value.get(parentId) || []) {
      if (seen.has(node.id) || (filter && !matches.has(node.id))) continue;
      const children = byParent.value.get(node.id) || [];
      result.push({ node, depth, hasChildren: children.length > 0 });
      if (filter || expanded.value.has(node.id)) visit(node.id, depth + 1, new Set([...seen, node.id]));
    }
  };
  visit('', 0, new Set());
  return result;
});
const parentOptions = computed(() => {
  const excluded = new Set([draft.value.id]);
  for (let changed = true; changed;) {
    changed = false;
    for (const node of nodes.value) {
      if (!excluded.has(node.id) && node.parentId && excluded.has(node.parentId)) { excluded.add(node.id); changed = true; }
    }
  }
  return [{ label: t('wiki.treeRoot'), value: '' }, ...nodes.value.filter(node => !excluded.has(node.id)).map(node => ({ label: node.title, value: node.id }))];
});
const relationOptions = computed(() => [
  { label: t('wiki.relation.navigation'), value: 'navigation' },
  { label: t('wiki.relation.subtopic'), value: 'subtopic' },
  { label: t('wiki.relation.typeOf'), value: 'type_of', disabled: draft.value.kind === 'category' || !nodes.value.find(node => node.id === draft.value.parentId)?.pageId },
]);
watch(() => draft.value.parentId, () => {
  if (draft.value.relationKind === 'type_of' && (draft.value.kind === 'category' || !nodes.value.find(node => node.id === draft.value.parentId)?.pageId)) {
    draft.value.relationKind = 'navigation';
  }
});
watch(() => props.selectedPageId, pageId => {
  const byId = new Map(nodes.value.map(node => [node.id, node]));
  let current = nodes.value.find(node => node.pageId === pageId);
  const next = new Set(expanded.value);
  while (current?.parentId) {
    next.add(current.parentId);
    current = byId.get(current.parentId);
  }
  expanded.value = next;
});

async function load(background = false) {
  if (!background) loading.value = true;
  try {
    const next = await fetchWikiTree();
    if (JSON.stringify(next) !== JSON.stringify(nodes.value)) nodes.value = next;
    emit('loaded', nodes.value);
    if (!props.selectedPageId) {
      const firstPage = nodes.value.find(node => node.pageId);
      if (firstPage?.pageId) emit('select', firstPage.pageId, false);
    }
    if (!background) expanded.value = new Set(nodes.value.filter(node => !node.parentId).map(node => node.id));
  }
  catch { if (!background) message.error(t('wiki.loadingFailed')); emit('loaded', nodes.value); }
  finally { loading.value = false; }
}
function toggle(id: string) {
  const next = new Set(expanded.value);
  if (next.has(id)) next.delete(id); else next.add(id);
  expanded.value = next;
  if (nodes.value.find(node => node.id === id && !node.pageId)) void markRead(id);
}
function select(node: WikiTreeNode) {
  if (node.pageId) emit('select', node.pageId, true);
  else toggle(node.id);
}
async function markRead(id: string) {
  const node = nodes.value.find(item => item.id === id);
  if (!node?.unread) return;
  try {
    await markWikiTreeNodeRead(id);
    node.unread = false;
  } catch { message.error(t('wiki.readStateFailed')); }
}
async function markPageRead(pageId: string) {
  const node = nodes.value.find(item => item.pageId === pageId);
  if (node) await markRead(node.id);
}
async function markAllRead() {
  if (batchReading.value || !unreadCount.value) return;
  batchReading.value = true;
  try {
    await markAllWikiTreeNodesRead();
    nodes.value = await fetchWikiTree();
    emit('loaded', nodes.value);
    message.success(t('wiki.allRead'));
  } catch { message.error(t('wiki.readStateFailed')); }
  finally { batchReading.value = false; }
}
function openCreate(parentId: string | null) {
  draft.value = { id: '', kind: 'category', title: '', parentId: parentId || '', relationKind: 'navigation', sortOrder: 0 };
  editorMode.value = 'create'; showEditor.value = true;
}
function openEdit(node: WikiTreeNode) {
  draft.value = { id: node.id, kind: node.kind, title: node.title, parentId: node.parentId || '', relationKind: node.relationKind, sortOrder: node.sortOrder };
  editorMode.value = 'edit'; showEditor.value = true;
}
async function save() {
  saving.value = true;
  try {
    nodes.value = editorMode.value === 'create'
      ? await createWikiCategory(draft.value.title, draft.value.parentId || null)
      : await updateWikiNode(draft.value.id, { parentId: draft.value.parentId || null, title: draft.value.kind === 'category' ? draft.value.title : undefined, relationKind: draft.value.relationKind, sortOrder: draft.value.sortOrder });
    if (draft.value.parentId) expanded.value = new Set([...expanded.value, draft.value.parentId]);
    showEditor.value = false; message.success(t('wiki.saved'));
  } catch { message.error(t('wiki.failed')); }
  finally { saving.value = false; }
}
async function removeCategory() {
  try { nodes.value = await deleteWikiCategory(draft.value.id); showEditor.value = false; message.success(t('wiki.saved')); }
  catch { message.error(t('wiki.failed')); }
}
defineExpose({ load, markPageRead });
onMounted(load);
</script>

<style scoped>
.tree-panel { display: flex; flex-direction: column; height: 100%; min-height: 0; }
.tree-actions { display: flex; justify-content: space-between; gap: 8px; padding: 10px 0; }
.tree-unread-toolbar { display: flex; align-items: center; justify-content: space-between; min-height: 30px; padding: 0 4px 8px; color: #7b8494; font-size: 12px; }
.tree-scroll { overflow: auto; flex: 1; min-height: 0; }
.tree-row { display: flex; align-items: center; gap: 5px; min-height: 36px; border-radius: 6px; }
.tree-row:hover, .tree-row.active { background: #f1f5ff; }
.tree-chevron, .tree-menu, .tree-title { border: 0; background: none; cursor: pointer; }
.tree-chevron, .tree-menu, .tree-kind { display: inline-flex; align-items: center; justify-content: center; flex: none; height: 24px; }
.tree-chevron { width: 20px; color: #68758d; }
.tree-chevron.hidden { visibility: hidden; }
.tree-kind { width: 20px; color: #6775ae; }
.tree-kind.category { color: #77869d; }
.tree-kind.concept { color: #6675bf; }
.tree-kind.entity { color: #4c6cbd; }
.tree-title { flex: 1; min-width: 0; text-align: left; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: #25334b; font-size: 13px; }
.tree-menu { width: 25px; color: #798397; opacity: 0; pointer-events: none; transition: opacity .15s ease; }
.tree-unread { flex: none; width: 6px; height: 6px; border-radius: 50%; background: #ed5a60; box-shadow: 0 0 0 2px #fff; }
.tree-row:hover .tree-menu, .tree-row:focus-within .tree-menu { opacity: 1; pointer-events: auto; }
@media (any-hover: none) { .tree-menu { opacity: 1; pointer-events: auto; } }
.tree-empty { margin: 0; color: #9299a8; padding: 24px 8px; font-size: 13px; line-height: 1.6; }
.field-label { margin-bottom: 7px; font-size: 13px; }
</style>
