<template>
  <div class="wiki-graph-view">
    <div class="graph-workspace">
      <section class="graph-canvas-panel">
        <div class="graph-toolbar">
          <div class="graph-search-wrap">
            <n-input v-model:value="search" clearable size="small" :placeholder="t('wiki.graph.search')" />
            <div v-if="search.trim() && searchResults.length" class="graph-search-results">
              <button v-for="result in searchResults" :key="result.id" type="button" @click="jumpTo(result.id)">
                <span class="graph-kind-dot" :class="`kind-${result.kind}`" />
                <span>{{ result.title }}</span>
                <small>{{ t(`wiki.${result.kind}`) }}</small>
              </button>
            </div>
          </div>
          <div class="graph-type-filters">
            <button v-for="kind in graphKinds" :key="kind" type="button" :class="{ active: enabledKinds.includes(kind) }" @click="toggleKind(kind)">
              <span class="graph-kind-dot" :class="`kind-${kind}`" />{{ t(`wiki.${kind}`) }}
            </button>
          </div>
        </div>
        <div v-if="loading" class="graph-canvas-state"><n-spin size="medium" /></div>
        <div v-else-if="!graph.nodes.length" class="graph-canvas-state"><n-empty :description="t('wiki.graph.empty')" /></div>
        <template v-else>
          <svg class="graph-canvas" :viewBox="`0 0 ${wikiGraphBounds.width} ${wikiGraphBounds.height}`" @pointerdown="startPan" @pointermove="movePan" @pointerup="stopPan" @pointercancel="stopPan" @wheel.prevent="onWheel">
            <defs><pattern id="wiki-graph-grid" width="45" height="45" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.2" fill="#dfe7f5" /></pattern></defs>
            <rect width="100%" height="100%" fill="url(#wiki-graph-grid)" />
            <g :transform="`translate(${wikiGraphBounds.width / 2 + panX} ${wikiGraphBounds.height / 2 + panY}) scale(${zoom}) translate(${-wikiGraphBounds.width / 2} ${-wikiGraphBounds.height / 2})`">
              <line v-for="edge in graph.edges" :key="`${edge.source}:${edge.target}:${edge.kind}`"
                :x1="pointMap[edge.source]?.x" :y1="pointMap[edge.source]?.y" :x2="pointMap[edge.target]?.x" :y2="pointMap[edge.target]?.y"
                :class="['graph-edge', { highlighted: edge.source === selectedId || edge.target === selectedId, muted: selectedId && edge.source !== selectedId && edge.target !== selectedId, sourced: edge.kind === 'source' }]" />
              <g v-for="node in graph.nodes" :key="node.id" class="graph-node" :class="[`kind-${node.kind}`, { selected: selectedId === node.id, muted: selectedId && !connectedIds.has(node.id) }]"
                :transform="`translate(${pointMap[node.id]?.x || 0} ${pointMap[node.id]?.y || 0})`" @click.stop="selectNode(node.id)">
                <circle class="graph-node-halo" :r="(pointMap[node.id]?.radius || 10) + 11" />
                <circle class="graph-node-core" :r="pointMap[node.id]?.radius || 10" />
                <title>{{ node.title }}</title>
              </g>
              <g v-for="label in labels" :key="label.id" class="graph-label" :class="[{ selected: selectedId === label.id, muted: selectedId && !connectedIds.has(label.id) }, `kind-${label.kind}`]" :transform="`translate(${label.x} ${label.y})`">
                <rect :width="label.width" :height="label.height" rx="7" />
                <text :x="label.width / 2" :y="label.height / 2" dominant-baseline="central" text-anchor="middle">{{ label.text }}</text>
              </g>
            </g>
          </svg>
          <div class="graph-canvas-footer">
            <span>{{ t('wiki.graph.count', { shown: graph.nodes.length, total: graph.total }) }}</span>
            <span v-if="graph.truncated">{{ t('wiki.graph.truncated') }}</span>
            <div class="graph-zoom"><n-button size="tiny" quaternary @click="zoom = Math.max(0.45, zoom - 0.2)">−</n-button><span>{{ Math.round(zoom * 100) }}%</span><n-button size="tiny" quaternary @click="zoom = Math.min(3, zoom + 0.2)">+</n-button><n-button size="tiny" quaternary @click="resetViewport">{{ t('wiki.graph.fit') }}</n-button></div>
          </div>
        </template>
      </section>
      <aside class="graph-inspector">
        <div class="graph-inspector-actions">
          <n-button size="small" secondary @click="loadOverview">{{ t('wiki.graph.overview') }}</n-button>
          <n-button size="small" quaternary @click="emit('close')">{{ t('wiki.graph.back') }}</n-button>
        </div>
        <div class="graph-inspector-body">
        <div v-if="selectedNode" class="inspector-content">
          <span class="inspector-kind"><span class="graph-kind-dot" :class="`kind-${selectedNode.kind}`" />{{ t(`wiki.${selectedNode.kind}`) }}</span>
          <h3>{{ selectedNode.title }}</h3>
          <p class="inspector-description">{{ selectedNode.description || t('wiki.graph.noDescription') }}</p>
          <div class="inspector-metrics"><div><strong>{{ selectedNode.linkCount }}</strong><span>{{ t('wiki.graph.connections') }}</span></div><div><strong>{{ selectedNode.sourceCount }}</strong><span>{{ t('wiki.graph.sources') }}</span></div></div>
          <KnowledgeUsageMetrics :usage="selectedNode.usage" />
          <div class="inspector-actions"><n-button size="small" type="primary" @click="emit('open', selectedNode.id)">{{ t('wiki.graph.readPage') }}</n-button><n-button size="small" secondary @click="focusNode(selectedNode.id)">{{ t('wiki.graph.focus') }}</n-button></div>
          <div v-if="relatedNodes.length" class="inspector-related"><h4>{{ t('wiki.graph.related') }}</h4><button v-for="node in relatedNodes.slice(0, 20)" :key="node.id" type="button" @click="selectNode(node.id)"><span class="graph-kind-dot" :class="`kind-${node.kind}`" />{{ node.title }}</button></div>
        </div>
        <div v-else class="inspector-placeholder"><div class="inspector-placeholder-icon">◎</div><h3>{{ t('wiki.graph.selectTitle') }}</h3><p>{{ t('wiki.graph.selectHelp') }}</p><div class="inspector-legend"><span v-for="kind in graphKinds" :key="kind"><i class="graph-kind-dot" :class="`kind-${kind}`" />{{ t(`wiki.${kind}`) }}</span></div></div>
        </div>
      </aside>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useKnowledgeUsage } from './useKnowledgeUsage';
import { recordKnowledgeView } from '@/api/knowledge-usage';
import KnowledgeUsageMetrics from './KnowledgeUsageMetrics.vue';
import { computed, onUnmounted, ref, watch } from 'vue';
import { NButton, NEmpty, NInput, NSpin, useMessage } from 'naive-ui';
import { fetchWikiGraph, searchWikiGraph, type WikiGraphData, type WikiGraphNode } from '@/api/knowledge-wiki';
import { t } from '@/composables/i18n';
import { layoutWikiGraph, wikiGraphBounds } from './wikiGraphLayout';
import { layoutWikiGraphLabels } from './wikiGraphLabels';

const emit = defineEmits<{ close: []; open: [id: string] }>();
const message = useMessage();
const graphKinds = ['summary', 'concept', 'entity'] as const;
type GraphKind = typeof graphKinds[number];
const enabledKinds = ref<GraphKind[]>([...graphKinds]);
const graph = ref<WikiGraphData>({ nodes: [], edges: [], total: 0, truncated: false });
useKnowledgeUsage('wiki', () => graph.value.nodes);
const loading = ref(false);
const selectedId = ref('');
const focusId = ref('');
const search = ref('');
const searchResults = ref<Array<Pick<WikiGraphNode, 'id' | 'title' | 'kind'>>>([]);
const zoom = ref(1);
const panX = ref(0);
const panY = ref(0);
let searchTimer: number | undefined;
let requestId = 0;
let searchId = 0;
let dragging: { x: number; y: number } | null = null;

const points = computed(() => layoutWikiGraph(graph.value));
const labels = computed(() => layoutWikiGraphLabels(graph.value.nodes, points.value));
const pointMap = computed(() => Object.fromEntries(points.value.map(point => [point.id, point])));
const nodeMap = computed(() => new Map(graph.value.nodes.map(node => [node.id, node])));
const selectedNode = computed(() => nodeMap.value.get(selectedId.value));
const connectedIds = computed(() => {
  const ids = new Set([selectedId.value]);
  for (const edge of graph.value.edges) {
    if (edge.source === selectedId.value) ids.add(edge.target);
    if (edge.target === selectedId.value) ids.add(edge.source);
  }
  return ids;
});
const relatedNodes = computed(() => [...connectedIds.value].filter(id => id !== selectedId.value).map(id => nodeMap.value.get(id)).filter((node): node is WikiGraphNode => Boolean(node)).sort((a, b) => b.linkCount - a.linkCount));

function resetViewport() { zoom.value = 1; panX.value = 0; panY.value = 0; }
function selectNode(id: string) {
  const changed = selectedId.value !== id;
  selectedId.value = id; search.value = ''; searchResults.value = [];
  if (changed) void recordKnowledgeView('wiki', id).then(usage => {
    const node = nodeMap.value.get(id); if (node) node.usage = usage;
  }).catch(() => {});
}
async function loadGraph(background = false) {
  if (background && loading.value) return;
  const current = ++requestId;
  if (!background) loading.value = true;
  try {
    const result = await fetchWikiGraph({ mode: focusId.value ? 'focus' : 'overview', center: focusId.value, kinds: enabledKinds.value, limit: 100 });
    if (current !== requestId) return;
    if (JSON.stringify(result) !== JSON.stringify(graph.value)) graph.value = result;
    if (selectedId.value && !result.nodes.some(node => node.id === selectedId.value)) selectedId.value = '';
    if (!background) {
      resetViewport();
      if (window.innerWidth < 560) zoom.value = 1.8;
      else if (window.innerWidth < 850) zoom.value = 1.35;
    }
  } catch { if (current === requestId && !background) message.error(t('wiki.loadingFailed')); }
  finally { if (current === requestId) loading.value = false; }
}
defineExpose({ refresh: () => loadGraph(true) });
function loadOverview() { focusId.value = ''; selectedId.value = ''; void loadGraph(); }
function focusNode(id: string) {
  focusId.value = id;
  void loadGraph().then(() => { if (focusId.value === id && nodeMap.value.has(id)) selectNode(id); });
}
function toggleKind(kind: GraphKind) {
  if (enabledKinds.value.length === 1 && enabledKinds.value.includes(kind)) return;
  enabledKinds.value = enabledKinds.value.includes(kind) ? enabledKinds.value.filter(item => item !== kind) : [...enabledKinds.value, kind];
  if (focusId.value && !enabledKinds.value.includes(nodeMap.value.get(focusId.value)?.kind as GraphKind)) focusId.value = '';
  void loadGraph();
}
async function jumpTo(id: string) {
  if (nodeMap.value.has(id)) selectNode(id);
  else {
    const kind = searchResults.value.find(item => item.id === id)?.kind;
    if (kind && !enabledKinds.value.includes(kind)) enabledKinds.value = [...enabledKinds.value, kind];
    focusNode(id);
  }
}
watch(search, value => {
  searchId += 1;
  const current = searchId;
  if (searchTimer) window.clearTimeout(searchTimer);
  if (!value.trim()) { searchResults.value = []; return; }
  searchTimer = window.setTimeout(async () => {
    try { const results = await searchWikiGraph(value.trim()); if (current === searchId) searchResults.value = results; }
    catch { if (current === searchId) { searchResults.value = []; message.error(t('wiki.loadingFailed')); } }
  }, 250);
});
function startPan(event: PointerEvent) {
  if (event.target !== event.currentTarget && !(event.target instanceof SVGRectElement)) return;
  dragging = { x: event.clientX, y: event.clientY };
  (event.currentTarget as SVGSVGElement).setPointerCapture(event.pointerId);
}
function movePan(event: PointerEvent) {
  if (!dragging) return;
  const width = (event.currentTarget as SVGSVGElement).getBoundingClientRect().width;
  const factor = wikiGraphBounds.width / Math.max(width, 1);
  panX.value += (event.clientX - dragging.x) * factor;
  panY.value += (event.clientY - dragging.y) * factor;
  dragging = { x: event.clientX, y: event.clientY };
}
function stopPan() { dragging = null; }
function onWheel(event: WheelEvent) { zoom.value = Math.min(3, Math.max(0.45, zoom.value * (event.deltaY < 0 ? 1.1 : 0.9))); }
onUnmounted(() => { requestId += 1; searchId += 1; if (searchTimer) window.clearTimeout(searchTimer); });
void loadGraph();
</script>

<style scoped src="./wikiGraphView.css"></style>
