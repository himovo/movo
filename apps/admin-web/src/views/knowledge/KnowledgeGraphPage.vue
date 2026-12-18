<template>
  <div class="knowledge-graph-shell">
    <Teleport v-if="headerReady" to="#header-actions-teleport-target">
      <n-space :size="8">
        <n-button size="small" quaternary @click="showTasks = true"><template #icon><n-icon><TimeOutline /></n-icon></template>{{ t('graph.tasks') }}<span v-if="activeTaskCount" class="task-count">{{ activeTaskCount }}</span></n-button>
        <n-button size="small" quaternary @click="showBackfill = true"><template #icon><n-icon><CloudUploadOutline /></n-icon></template>{{ t('graph.backfill') }}</n-button>
        <n-button size="small" quaternary @click="showSettings = true"><template #icon><n-icon><SettingsOutline /></n-icon></template>{{ t('graph.settings') }}</n-button>
      </n-space>
    </Teleport>
    <div class="knowledge-graph-workspace">
      <section class="kg-canvas-panel">
        <div class="kg-toolbar">
          <n-input v-model:value="search" clearable size="small" :placeholder="t('graph.search')" />
          <n-button size="small" secondary @click="resetGraph"><template #icon><n-icon><ScanOutline /></n-icon></template>{{ t('graph.overview') }}</n-button>
        </div>
        <div v-if="loading" class="kg-state"><n-spin /></div>
        <div v-else-if="!status.enabled" class="kg-state kg-empty"><h3>{{ t('graph.disabled') }}</h3><p>{{ t('graph.disabledHelp') }}</p><n-button type="primary" @click="showSettings = true"><template #icon><n-icon><SettingsOutline /></n-icon></template>{{ t('graph.settings') }}</n-button></div>
        <div v-else-if="!status.connected" class="kg-state kg-empty"><h3>{{ t('graph.disconnected') }}</h3><p>{{ t('graph.disconnectedHelp') }}</p></div>
        <div v-else-if="graphError" class="kg-state kg-empty"><h3>{{ t('graph.loadFailed') }}</h3><n-button secondary @click="loadGraph()"><template #icon><n-icon><RefreshOutline /></n-icon></template>{{ t('graph.retry') }}</n-button></div>
        <div v-else-if="!graph.nodes.length" class="kg-state kg-empty"><h3>{{ t('graph.empty') }}</h3><p>{{ t('graph.emptyHelp') }}</p><n-button type="primary" @click="showBackfill = true"><template #icon><n-icon><CloudUploadOutline /></n-icon></template>{{ t('graph.backfill') }}</n-button></div>
        <template v-else>
          <svg class="kg-canvas" :viewBox="`0 0 ${wikiGraphBounds.width} ${wikiGraphBounds.height}`" @pointerdown="startPan" @pointermove="movePan" @pointerup="stopPan" @pointercancel="stopPan" @wheel.prevent="onWheel">
            <defs><pattern id="kg-grid" width="45" height="45" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.2" fill="#dfe7f5" /></pattern></defs>
            <rect width="100%" height="100%" fill="url(#kg-grid)" />
            <g :transform="`translate(${wikiGraphBounds.width / 2 + panX} ${wikiGraphBounds.height / 2 + panY}) scale(${zoom}) translate(${-wikiGraphBounds.width / 2} ${-wikiGraphBounds.height / 2})`">
              <g v-for="edge in graph.edges.filter(item => !item.hidden)" :key="`${edge.source}:${edge.type}:${edge.target}`" class="kg-edge-group" :class="{ active: selectedId === edge.source || selectedId === edge.target, muted: selectedId && selectedId !== edge.source && selectedId !== edge.target }">
                <line :x1="pointMap[edge.source]?.x" :y1="pointMap[edge.source]?.y" :x2="pointMap[edge.target]?.x" :y2="pointMap[edge.target]?.y" />
              </g>
              <g v-for="node in graph.nodes" :key="node.id" class="kg-node" :class="[`kind-${node.kind}`, { active: selectedId === node.id, muted: selectedId && selectedId !== node.id && !neighborIds.has(node.id) }]" :transform="`translate(${pointMap[node.id]?.x || 0} ${pointMap[node.id]?.y || 0})`" @click.stop="selectNode(node.id)">
                <circle :r="pointMap[node.id]?.radius || 10" /><title>{{ node.title }}</title>
              </g>
              <g v-for="label in labels" :key="label.id" class="kg-label" :class="{ active: selectedId === label.id, muted: selectedId && selectedId !== label.id && !neighborIds.has(label.id) }" :transform="`translate(${label.x} ${label.y})`">
                <rect :width="label.width" :height="label.height" rx="7" /><text :x="label.width / 2" :y="label.height / 2" dominant-baseline="central" text-anchor="middle">{{ label.text }}</text>
              </g>
            </g>
          </svg>
          <div class="kg-footer"><span>{{ t('graph.count', { shown: graph.nodes.length, total: graph.total }) }}</span><span v-if="graph.truncated">{{ t('graph.truncated') }}</span><div class="kg-zoom"><n-button size="tiny" quaternary @click="zoom = Math.max(0.45, zoom - 0.2)">−</n-button><span>{{ Math.round(zoom * 100) }}%</span><n-button size="tiny" quaternary @click="zoom = Math.min(3, zoom + 0.2)">+</n-button></div></div>
        </template>
      </section>
      <GraphInspector :node="selectedNode" :nodes="graph.nodes" :relations="selectedRelations" @focus="focusNode" @edit="showEdit = true" @toggle="toggleRelation" />
    </div>
    <n-modal v-model:show="showSettings" preset="card" style="max-width:600px"><GraphSettingsPanel v-if="settings" :settings="settings" @saved="onSettingsSaved" /></n-modal>
    <GraphEditDialog :show="showEdit" :node="selectedNode" :nodes="graph.nodes" @close="showEdit = false" @saved="onEdited" />
    <WikiBackfillDialog :show="showBackfill" mode="graph" :enabled="status.enabled && status.connected" @close="showBackfill = false" @submitted="onSubmitted" />
    <n-drawer v-model:show="showTasks" :width="minDrawerWidth" placement="right"><n-drawer-content :title="t('graph.tasks')" closable><GraphTaskList :tasks="tasks" @refresh="loadDocuments" @page="changeTaskPage" /></n-drawer-content></n-drawer>
  </div>
</template>

<script setup lang="ts">
import { useKnowledgeUsage } from './useKnowledgeUsage';
import { recordKnowledgeView } from '@/api/knowledge-usage';
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { NButton, NDrawer, NDrawerContent, NIcon, NInput, NModal, NSpace, NSpin, useMessage } from 'naive-ui';
import { CloudUploadOutline, RefreshOutline, ScanOutline, SettingsOutline, TimeOutline } from '@vicons/ionicons5';
import { fetchGraph, fetchGraphTasks, fetchGraphStatus, hideGraphRelation, showGraphRelation, type GraphData, type GraphDocument, type GraphEdge } from '@/api/knowledge-graph';
import type { KnowledgeTaskPage } from '@/api/knowledge-tasks';
import { fetchKnowledgeSettings, type KnowledgeSettings } from '@/api/knowledge-settings';
import { t } from '@/composables/i18n';
import { layoutWikiGraph, wikiGraphBounds } from './wikiGraphLayout';
import { layoutWikiGraphLabels } from './wikiGraphLabels';
import GraphInspector from './GraphInspector.vue';
import GraphEditDialog from './GraphEditDialog.vue';
import GraphSettingsPanel from './GraphSettingsPanel.vue';
import GraphTaskList from './GraphTaskList.vue';
import WikiBackfillDialog from './WikiBackfillDialog.vue';

const message = useMessage();
const status = ref({ enabled: false, connected: false });
const settings = ref<KnowledgeSettings | null>(null);
const graph = ref<GraphData>({ nodes: [], edges: [], total: 0, truncated: false });
const tasks = ref<KnowledgeTaskPage<GraphDocument>>({ items: [], total: 0, page: 1, pageSize: 20, activeCount: 0, runningCount: 0, queuedCount: 0, failedCount: 0, documentCount: 0 });
const taskPage = ref(1);
const activeTaskCount = computed(() => tasks.value.activeCount);
useKnowledgeUsage('graph', () => graph.value.nodes);
const loading = ref(true);
const graphError = ref(false);
const search = ref('');
const selectedId = ref('');
const center = ref('');
const showSettings = ref(false);
const showEdit = ref(false);
const showBackfill = ref(false);
const showTasks = ref(false);
const headerReady = ref(false);
const zoom = ref(1);
const panX = ref(0);
const panY = ref(0);
const minDrawerWidth = computed(() => Math.min(480, window.innerWidth - 32));
let drag: { x: number; y: number } | null = null;
let timer: number | undefined;
let poller: number | undefined;
let pollTicks = 0;
let polling = false;
let requestId = 0;
const layoutData = computed(() => ({ nodes: graph.value.nodes, edges: graph.value.edges.map(edge => ({ source: edge.source, target: edge.target, kind: 'link' as const })), total: graph.value.total, truncated: graph.value.truncated }));
const points = computed(() => layoutWikiGraph(layoutData.value));
const pointMap = computed(() => Object.fromEntries(points.value.map(point => [point.id, point])));
const labels = computed(() => layoutWikiGraphLabels(graph.value.nodes, points.value));
const selectedNode = computed(() => graph.value.nodes.find(node => node.id === selectedId.value));
const selectedRelations = computed(() => graph.value.edges.filter(edge => edge.source === selectedId.value || edge.target === selectedId.value));
const neighborIds = computed(() => new Set(selectedRelations.value.map(edge => edge.source === selectedId.value ? edge.target : edge.source)));

async function loadGraph(background = false) {
  if (background && loading.value) return;
  const current = ++requestId;
  if (!background) loading.value = true;
  try {
    const next = await fetchGraph({ center: center.value, query: search.value.trim(), limit: 100 });
    if (current !== requestId) return;
    if (JSON.stringify(next) !== JSON.stringify(graph.value)) graph.value = next;
    graphError.value = false;
    if (selectedId.value && !next.nodes.some(node => node.id === selectedId.value)) selectedId.value = '';
  } catch { if (current === requestId && !background) graphError.value = true; }
  finally { if (current === requestId) loading.value = false; }
}
async function loadDocuments(showError = true) {
  try {
    let next = await fetchGraphTasks(taskPage.value);
    const lastPage = Math.max(1, Math.ceil(next.total / next.pageSize));
    if (taskPage.value > lastPage) {
      taskPage.value = lastPage;
      next = await fetchGraphTasks(lastPage);
    }
    tasks.value = next;
  } catch { if (showError) message.error(t('graph.tasksLoadFailed')); }
}
async function changeTaskPage(value: number) { taskPage.value = value; await loadDocuments(); }
async function refresh() {
  try { status.value = await fetchGraphStatus(); }
  catch { message.error(t('graph.statusLoadFailed')); loading.value = false; return; }
  try { settings.value = await fetchKnowledgeSettings(); }
  catch { message.error(t('graph.settingsLoadFailed')); }
  if (status.value.enabled && status.value.connected) await loadGraph();
  else loading.value = false;
  await loadDocuments();
}
function selectNode(id: string) {
  if (selectedId.value === id) return;
  selectedId.value = id;
  void recordKnowledgeView('graph', id).then(usage => {
    const node = graph.value.nodes.find(item => item.id === id); if (node) node.usage = usage;
  }).catch(() => {});
}
function focusNode(id: string) { center.value = id; selectNode(id); search.value = ''; if (timer) window.clearTimeout(timer); void loadGraph(); }
function resetGraph() { center.value = ''; search.value = ''; selectedId.value = ''; zoom.value = 1; panX.value = 0; panY.value = 0; void loadGraph(); }
function onSettingsSaved(value: KnowledgeSettings) { settings.value = value; showSettings.value = false; void refresh(); }
function onSubmitted() { taskPage.value = 1; void loadDocuments(); }
function onEdited() { selectedId.value = ''; void loadGraph(); }
async function toggleRelation(edge: GraphEdge) {
  try {
    if (edge.hidden) await showGraphRelation(edge);
    else await hideGraphRelation(edge);
    await loadGraph();
    message.success(t('graph.saved'));
  } catch { message.error(t('graph.editFailed')); }
}
watch(search, () => { if (timer) window.clearTimeout(timer); if (center.value && !search.value.trim()) return; center.value = ''; selectedId.value = ''; timer = window.setTimeout(() => { if (status.value.enabled && status.value.connected) void loadGraph(); }, 250); });
function startPan(event: PointerEvent) { if (!(event.target instanceof SVGRectElement)) return; drag = { x: event.clientX, y: event.clientY }; (event.currentTarget as SVGSVGElement).setPointerCapture(event.pointerId); }
function movePan(event: PointerEvent) { if (!drag) return; const width = (event.currentTarget as SVGSVGElement).getBoundingClientRect().width; const factor = wikiGraphBounds.width / Math.max(width, 1); panX.value += (event.clientX - drag.x) * factor; panY.value += (event.clientY - drag.y) * factor; drag = { x: event.clientX, y: event.clientY }; }
function stopPan() { drag = null; }
function onWheel(event: WheelEvent) { zoom.value = Math.min(3, Math.max(0.45, zoom.value * (event.deltaY < 0 ? 1.1 : 0.9))); }
async function pollUpdates() {
  if (polling) return;
  polling = true;
  try {
    const wasActive = activeTaskCount.value > 0;
    const previousCompletion = tasks.value.latestCompletedAt;
    await loadDocuments(false);
    if (status.value.enabled && status.value.connected &&
        (wasActive || activeTaskCount.value > 0 || tasks.value.latestCompletedAt !== previousCompletion)) {
      await loadGraph(true);
    }
  } finally { polling = false; }
}
onMounted(() => {
  headerReady.value = Boolean(document.querySelector('#header-actions-teleport-target'));
  void refresh();
  poller = window.setInterval(() => {
    pollTicks += 1;
    if (showTasks.value || activeTaskCount.value > 0 || pollTicks % 3 === 0) void pollUpdates();
  }, 5000);
});
onUnmounted(() => { requestId += 1; if (timer) window.clearTimeout(timer); if (poller) window.clearInterval(poller); });
</script>

<style scoped src="./knowledgeGraphPage.css"></style>
