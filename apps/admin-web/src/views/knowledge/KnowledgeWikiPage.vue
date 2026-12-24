<template>
  <div class="wiki-shell">
    <Teleport v-if="headerActionsReady" to="#header-actions-teleport-target">
      <n-space :size="8">
        <n-button size="small" :type="showGraph ? 'primary' : 'default'" :quaternary="!showGraph" @click="showGraph = !showGraph"><template #icon><n-icon><GitNetworkOutline /></n-icon></template>{{ t('wiki.graph.title') }}</n-button>
        <n-button size="small" quaternary @click="showTasks = true"><template #icon><n-icon><TimeOutline /></n-icon></template>{{ t('wiki.tasks.title') }}<span v-if="activeTaskCount" class="task-count">{{ activeTaskCount }}</span></n-button>
        <n-button size="small" quaternary @click="refresh"><template #icon><n-icon><RefreshOutline /></n-icon></template>{{ t('wiki.refresh') }}</n-button>
        <n-button v-if="!isGlobalEmpty" size="small" quaternary @click="showBackfill = true"><template #icon><n-icon><CloudUploadOutline /></n-icon></template>{{ t('wiki.backfill') }}</n-button>
        <n-button size="small" quaternary @click="showSettings = true"><template #icon><n-icon><SettingsOutline /></n-icon></template>{{ t('wiki.settings') }}</n-button>
      </n-space>
    </Teleport>
    <div class="wiki-layout" :class="{ 'wiki-layout-graph': showGraph }">
      <aside v-if="!showGraph" class="wiki-sidebar">
        <div class="wiki-sidebar-tabs"><n-button size="small" :secondary="showSummaries" :type="showSummaries ? 'default' : 'primary'" @click="switchToTopics"><template #icon><n-icon><GitNetworkOutline /></n-icon></template>{{ t('wiki.topics') }}</n-button><n-button size="small" :secondary="!showSummaries" :type="showSummaries ? 'primary' : 'default'" @click="switchToSummaries"><template #icon><n-icon><DocumentTextOutline /></n-icon></template>{{ t('wiki.summary') }}</n-button></div>
        <WikiTreePanel v-if="!showSummaries" ref="treePanel" :selected-page-id="selected?.id || null" @select="openPage" @loaded="onTreeLoaded" />
        <template v-else>
          <div class="wiki-index">
            <button v-for="item in pages" :key="item.id" class="wiki-index-item" :class="{ active: selected?.id === item.id }" @click="openPage(item.id)"><strong>{{ item.title }}</strong><span>{{ item.description }}</span></button>
            <div v-if="!initialLoading && !pages.length" class="wiki-empty admin-centered-state">{{ t('wiki.emptySummary') }}</div>
          </div>
          <n-pagination v-if="total > 30" v-model:page="page" :page-count="Math.ceil(total / 30)" size="small" @update:page="loadPages" />
        </template>
      </aside>
      <main class="wiki-main" :class="{ 'wiki-main-empty': (isGlobalEmpty && !initialLoading) || showGraph }">
        <WikiGraphView v-if="showGraph" ref="wikiGraph" @close="showGraph = false" @open="openGraphPage" />
        <div v-else-if="initialLoading" class="wiki-loading"><n-spin size="medium" /></div>
        <WikiEmptyState v-else-if="isGlobalEmpty" :mode="emptyMode" @settings="showSettings = true" @documents="openDocuments" @backfill="showBackfill = true" @refresh="refresh" />
        <div v-else-if="showSummaries && !pages.length" class="wiki-tab-empty">{{ t('wiki.emptySummary') }}</div>
        <WikiPageViewer v-else :page="selected" :link-titles="linkTitles" :document-names="documentNames" @open="openPage" @updated="replacePage" />
      </main>
    </div>
    <WikiTaskDrawer :show="showTasks" :tasks="tasks" @close="showTasks = false" @page="changeTaskPage" />
    <n-modal v-model:show="showSettings" preset="card" style="max-width: 600px"><WikiSettingsPanel v-if="settings" :settings="settings" @saved="settingsSaved" /></n-modal>
    <WikiBackfillDialog :show="showBackfill" :enabled="Boolean(settings?.wiki.enabled)" @close="showBackfill = false" @submitted="onBackfillSubmitted" />
  </div>
</template>

<script setup lang="ts">
import { useKnowledgeUsage } from './useKnowledgeUsage';
import { recordKnowledgeView } from '@/api/knowledge-usage';
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { NButton, NIcon, NModal, NPagination, NSpace, NSpin, useMessage } from 'naive-ui';
import { CloudUploadOutline, DocumentTextOutline, GitNetworkOutline, RefreshOutline, SettingsOutline, TimeOutline } from '@vicons/ionicons5';
import { useRouter } from 'vue-router';
import { t } from '@/composables/i18n';
import { fetchKnowledgeSettings, type KnowledgeSettings } from '@/api/knowledge-settings';
import { fetchWikiTasks, fetchWikiPage, fetchWikiPages, markWikiTreeNodeRead, type WikiDocument, type WikiPage, type WikiTreeNode } from '@/api/knowledge-wiki';
import type { KnowledgeTaskPage } from '@/api/knowledge-tasks';
import WikiBackfillDialog from './WikiBackfillDialog.vue';
import WikiGraphView from './WikiGraphView.vue';
import WikiEmptyState from './WikiEmptyState.vue';
import WikiPageViewer from './WikiPageViewer.vue';
import WikiSettingsPanel from './WikiSettingsPanel.vue';
import WikiTaskDrawer from './WikiTaskDrawer.vue';
import WikiTreePanel from './WikiTreePanel.vue';

const message = useMessage();
const router = useRouter();
const pages = ref<WikiPage[]>([]);
const selected = ref<WikiPage | null>(null);
const tasks = ref<KnowledgeTaskPage<WikiDocument>>({ items: [], total: 0, page: 1, pageSize: 20, activeCount: 0, runningCount: 0, queuedCount: 0, failedCount: 0, documentCount: 0 });
const taskPage = ref(1);
const settings = ref<KnowledgeSettings | null>(null);
const showSummaries = ref(false);
const treePanel = ref<InstanceType<typeof WikiTreePanel> | null>(null);
const treeNodes = ref<WikiTreeNode[]>([]);
const treeLoaded = ref(false);
const loading = ref(true);
const headerActionsReady = ref(false);
const page = ref(1);
const total = ref(0);
const showSettings = ref(false);
const showBackfill = ref(false);
const showTasks = ref(false);
const showGraph = ref(false);
const wikiGraph = ref<InstanceType<typeof WikiGraphView> | null>(null);
let refreshTimer: number | null = null;
let pollTicks = 0;
let polling = false;
const linkTitles = computed(() => Object.fromEntries(pages.value.map(item => [item.id, item.title])));
const documentNames = computed(() => selected.value?.documentNames || {});
const activeTaskCount = computed(() => tasks.value.activeCount);
const isGlobalEmpty = computed(() => total.value === 0 && !treeNodes.value.some(node => node.pageId));
const initialLoading = computed(() => loading.value || (!showSummaries.value && !treeLoaded.value));
const emptyMode = computed(() => {
  if (!settings.value?.wiki.enabled) return 'disabled';
  if (tasks.value.activeCount) return 'generating';
  if (!tasks.value.documentCount) return 'noDocuments';
  if (tasks.value.failedCount) return 'failed';
  return 'ready';
});
function onTreeLoaded(value: WikiTreeNode[]) { treeNodes.value = value; treeLoaded.value = true; }
function openDocuments() { void router.push('/knowledge/documents'); }
function switchToTopics() { showSummaries.value = false; selected.value = null; }
function switchToSummaries() { showSummaries.value = true; selected.value = null; if (pages.value[0]) void openPage(pages.value[0].id); }
async function openGraphPage(id: string) {
  showGraph.value = false;
  await openPage(id);
  showSummaries.value = selected.value?.kind === 'summary';
  if (selected.value) {
    const node = treeNodes.value.find(item => item.pageId === id);
    if (node) {
      try { await markWikiTreeNodeRead(node.id); }
      catch { message.error(t('wiki.readStateFailed')); }
    }
  }
}

async function loadPages() {
  try {
    const result = await fetchWikiPages('', 'summary', page.value);
    if (JSON.stringify(result.items) !== JSON.stringify(pages.value)) pages.value = result.items;
    total.value = result.total;
  } catch { message.error(t('wiki.loadingFailed')); }
}
const usageSelection = computed(() => selected.value ? [selected.value] : []);
useKnowledgeUsage('wiki', () => usageSelection.value);
let pageRequest = 0;
async function openPage(id: string, userInitiated = true) {
  const request = ++pageRequest;
  try {
    const changed = selected.value?.id !== id;
    const next = await fetchWikiPage(id);
    if (request !== pageRequest) return;
    selected.value = next;
    if (userInitiated && changed && selected.value.kind !== 'index') {
      void recordKnowledgeView('wiki', id).then(usage => {
        if (selected.value?.id === id) selected.value.usage = usage;
      }).catch(() => {});
    }
    if (userInitiated) await treePanel.value?.markPageRead(id);
  } catch { if (request === pageRequest) { selected.value = null; message.error(t('wiki.loadingFailed')); } }
}
async function reloadSelectedPage(background = false) {
  const id = selected.value?.id;
  if (!id) return;
  try {
    const next = await fetchWikiPage(id);
    if (selected.value?.id === id && JSON.stringify(next) !== JSON.stringify(selected.value)) selected.value = next;
  } catch { if (!background && selected.value?.id === id) selected.value = null; }
  if (!selected.value) await treePanel.value?.load();
}
async function fetchCurrentTaskPage() {
  let next = await fetchWikiTasks(taskPage.value);
  const lastPage = Math.max(1, Math.ceil(next.total / next.pageSize));
  if (taskPage.value > lastPage) {
    taskPage.value = lastPage;
    next = await fetchWikiTasks(lastPage);
  }
  return next;
}
async function refresh() {
  await wikiGraph.value?.refresh();
  await loadPages();
  await treePanel.value?.load();
  await reloadSelectedPage();
  try { tasks.value = await fetchCurrentTaskPage(); } catch { message.error(t('wiki.loadingFailed')); }
}
async function changeTaskPage(value: number) {
  taskPage.value = value;
  try { tasks.value = await fetchCurrentTaskPage(); }
  catch { message.error(t('wiki.loadingFailed')); }
}
async function pollTasks() {
  if (polling) return;
  polling = true;
  try {
    const next = await fetchCurrentTaskPage();
    const previousTasks = tasks.value;
    const prior = new Map(previousTasks.items.map(item => [item.id, item]));
    tasks.value = next;
    if (next.activeCount < previousTasks.activeCount || (next.latestCompletedAt && next.latestCompletedAt !== previousTasks.latestCompletedAt) || next.items.some(item => {
      if (item.status !== 'ready' && item.status !== 'failed') return false;
      const previous = prior.get(item.id);
      return !previous || previous.status !== item.status || previous.updatedAt !== item.updatedAt || previous.pageCount !== item.pageCount;
    })) {
      await wikiGraph.value?.refresh();
      await loadPages();
      await treePanel.value?.load(true);
      await reloadSelectedPage(true);
    }
  } catch { /* The next poll retries without interrupting reading. */ }
  finally { polling = false; }
}
function replacePage(value: WikiPage) { selected.value = { ...value, usage: value.usage || selected.value?.usage, documentNames: selected.value?.documentNames }; pages.value = pages.value.map(item => item.id === value.id ? value : item); void treePanel.value?.load(); }
function settingsSaved(value: KnowledgeSettings) { settings.value = value; showSettings.value = false; }
async function onBackfillSubmitted() {
  taskPage.value = 1;
  try { tasks.value = await fetchCurrentTaskPage(); }
  catch { message.error(t('wiki.loadingFailed')); }
}
onMounted(async () => {
  headerActionsReady.value = Boolean(document.querySelector('#header-actions-teleport-target'));
  try {
    await loadPages();
    [settings.value, tasks.value] = await Promise.all([fetchKnowledgeSettings(), fetchCurrentTaskPage()]);
  } catch { message.error(t('wiki.loadingFailed')); }
  finally { loading.value = false; }
  refreshTimer = window.setInterval(() => {
    pollTicks += 1;
    if (activeTaskCount.value || showTasks.value || pollTicks % 3 === 0) void pollTasks();
  }, 5000);
});
onUnmounted(() => { if (refreshTimer !== null) window.clearInterval(refreshTimer); });
</script>

<style scoped>
.wiki-shell { padding: 16px 24px; box-sizing: border-box; }
.wiki-layout { display: grid; grid-template-columns: 280px minmax(0, 1fr); height: calc(100vh - 124px); min-height: 470px; background: #fff; border: 1px solid #e7eaf0; border-radius: 14px; overflow: hidden; }
.wiki-layout-graph { grid-template-columns: minmax(0, 1fr); }
.wiki-sidebar { display: flex; flex-direction: column; min-height: 0; padding: 18px; border-right: 1px solid #e7eaf0; }
.wiki-sidebar-tabs { display: flex; gap: 8px; margin-bottom: 14px; }
.wiki-filter { margin: 12px 0; }
.wiki-index { flex: 1; min-height: 0; overflow-y: auto; }
.wiki-index-item { display: flex; flex-direction: column; text-align: left; width: 100%; padding: 12px; border: 0; border-radius: 8px; background: transparent; cursor: pointer; gap: 4px; }
.wiki-index-item:hover, .wiki-index-item.active { background: #f1f5ff; }
.wiki-index-item small { color: #6c79bd; }
.wiki-index-item strong { font-size: 14px; }
.wiki-index-item span { color: #9299a8; white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
.wiki-main { min-height: 0; padding: 22px 36px; overflow: auto; }
.wiki-main-empty { padding: 0; }
.wiki-loading, .wiki-tab-empty { height: 100%; display: flex; align-items: center; justify-content: center; color: #8b95a7; font-size: 14px; }
.wiki-empty { color: #9299a8; padding: 30px 8px; }
.task-count { display: inline-flex; align-items: center; justify-content: center; min-width: 16px; height: 16px; padding: 0 3px; margin-left: 4px; border-radius: 9px; background: #3867f6; color: #fff; font-size: 10px; }
@media (max-width: 900px) { .wiki-shell { padding: 12px; } .wiki-layout { height: auto; min-height: 0; grid-template-columns: 1fr; } .wiki-sidebar { max-height: 320px; border-right: 0; border-bottom: 1px solid #e7eaf0; } .wiki-index { max-height: 200px; } .wiki-main { min-height: 360px; padding: 16px; } }
</style>
