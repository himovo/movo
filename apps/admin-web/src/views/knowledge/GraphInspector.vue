<template>
  <aside class="kg-inspector">
    <template v-if="node">
      <div class="kg-kind">{{ t(`wiki.${node.kind}`) }}</div>
      <h2>{{ node.title }}</h2>
      <component :is="ProductDerivedPermissions" v-if="ProductDerivedPermissions" kind="graph_node" :resource-id="node.id" />
      <n-button size="small" secondary @click="emit('edit')"><template #icon><n-icon><CreateOutline /></n-icon></template>{{ t('graph.edit') }}</n-button>
      <p>{{ node.description || t('graph.noDescription') }}</p>
      <div v-if="node.attributeEvidence?.length" class="kg-attributes"><h3>{{ t('graph.attributes') }}</h3><ul><li v-for="item in node.attributeEvidence" :key="`${item.text}:${item.chunkId}`"><span>{{ item.text }}</span><router-link :to="{ path: `/knowledge/documents/${item.documentId}`, query: { chunkId: item.chunkId } }">{{ item.documentTitle }}</router-link></li></ul></div>
      <div class="kg-counts"><span>{{ t('graph.connections', { count: node.linkCount }) }}</span><span>{{ t('graph.sources', { count: node.sourceCount }) }}</span></div>
      <KnowledgeUsageMetrics :usage="node.usage" />
      <h3>{{ t('graph.relations') }}</h3>
      <div v-for="relation in relations" :key="`${relation.source}:${relation.type}:${relation.target}`" class="kg-relation">
        <div class="kg-relation-title"><strong>{{ relation.source === node.id ? t('graph.outgoing') : t('graph.incoming') }}</strong><span>{{ relationLabel(relation.type) }}</span><button type="button" @click="emit('focus', relation.source === node.id ? relation.target : relation.source)">{{ peerTitle(relation) }}</button><button type="button" class="kg-hide" @click="emit('toggle', relation)">{{ t(relation.hidden ? 'graph.showRelation' : 'graph.hideRelation') }}</button></div>
        <p v-if="relation.evidence[0]?.description"><span v-if="relation.evidence[0]?.assertion && relation.evidence[0].assertion !== 'established'" class="kg-qualification">{{ t(`graph.assertion.${relation.evidence[0].assertion}`) }} · </span>{{ relation.evidence[0].description }}</p>
        <details><summary>{{ t('graph.evidence', { count: relation.evidence.length }) }}</summary>
          <div v-for="item in relation.evidence" :key="item.id" class="kg-evidence"><div v-if="item.assertion && item.assertion !== 'established'" class="kg-qualification">{{ t(`graph.assertion.${item.assertion}`) }}</div><component :is="ProductDerivedPermissions" v-if="ProductDerivedPermissions" kind="graph_relation" :resource-id="JSON.stringify([relation.source,relation.type,relation.target])" /><blockquote>{{ item.quote }}</blockquote><div v-if="item.stateEvidence?.quote" class="kg-state-evidence"><strong>{{ t('graph.stateEvidence') }}</strong><blockquote>{{ item.stateEvidence.quote }}</blockquote><router-link v-for="chunkId in item.stateEvidence.chunkIds" :key="chunkId" :to="{ path: `/knowledge/documents/${item.documentId}`, query: { chunkId } }">{{ t('graph.qualifierSource') }}</router-link></div><ul v-if="item.qualifiers?.length" class="kg-qualifiers"><li v-for="(qualifier, index) in item.qualifiers" :key="index"><strong>{{ qualifier.label }}</strong>: {{ qualifier.value }}<router-link v-for="chunkId in qualifier.chunkIds" :key="chunkId" :to="{ path: `/knowledge/documents/${item.documentId}`, query: { chunkId } }">{{ t('graph.qualifierSource') }}</router-link></li></ul><router-link :to="{ path: `/knowledge/documents/${item.documentId}`, query: { chunkId: item.chunkId } }">{{ item.documentTitle }}</router-link></div>
        </details>
      </div>
      <n-empty v-if="!relations.length" :description="t('graph.noRelations')" />
    </template>
    <div v-else class="kg-inspector-empty"><span>◎</span><h3>{{ t('graph.selectNode') }}</h3><p>{{ t('graph.selectHelp') }}</p></div>
  </aside>
</template>

<script setup lang="ts">
import KnowledgeUsageMetrics from './KnowledgeUsageMetrics.vue';
import { NButton, NEmpty, NIcon } from 'naive-ui';
import { CreateOutline } from '@vicons/ionicons5';
import { type GraphEdge, type GraphNode } from '@/api/knowledge-graph';
import { t } from '@/composables/i18n';
import product from '@movo-admin-product-extension';
const ProductDerivedPermissions = product.derivedKnowledgePermissions;

const props = defineProps<{ node?: GraphNode; nodes: GraphNode[]; relations: GraphEdge[] }>();
const emit = defineEmits<{ focus: [id: string]; edit: []; toggle: [edge: GraphEdge] }>();
function peerTitle(relation: GraphEdge) {
  const id = relation.source === props.node?.id ? relation.target : relation.source;
  return props.nodes.find(node => node.id === id)?.title || id;
}
function relationLabel(value: string) { const key = `graph.relation.${value}`; const label = t(key); return label === key ? value : label; }
</script>

<style scoped>
.kg-inspector { min-height: 0; overflow: auto; padding: 24px; border-left: 1px solid #e5eaf3; background: #fff; }
.kg-kind { color: #687bc0; font-size: 12px; font-weight: 700; }
h2 { margin: 10px 0 14px; font-size: 21px; overflow-wrap: anywhere; }
p { color: #65738a; line-height: 1.65; font-size: 13px; }
.kg-counts { display: flex; gap: 10px; padding: 14px 0; color: #6d7a91; font-size: 12px; }
.kg-attributes ul { margin: 0; padding-left: 20px; color: #65738a; font-size: 12px; line-height: 1.65; }
.kg-attributes li { margin-bottom: 6px; }
.kg-attributes li a { display: block; font-size: 11px; }
h3 { margin: 20px 0 10px; font-size: 14px; }
.kg-relation { padding: 13px 0; border-top: 1px solid #edf0f6; }
.kg-relation-title { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; font-size: 12px; }
.kg-relation-title strong { color: #6b7890; }
.kg-relation-title span { padding: 3px 7px; border-radius: 6px; background: #eef0ff; color: #5964ae; }
.kg-relation-title button { border: 0; background: transparent; color: #3565d6; cursor: pointer; overflow-wrap: anywhere; }
.kg-relation-title .kg-hide { margin-left: auto; color: #9a6470; }
.kg-relation p { margin: 6px 0; }
details { color: #728097; font-size: 12px; }
summary { cursor: pointer; }
.kg-qualification { margin-bottom: 6px; color: #94672d; }
.kg-qualifiers { padding-left: 16px; line-height: 1.7; }
.kg-qualifiers a { margin-left: 6px; }
.kg-evidence { padding: 8px 0; border-bottom: 1px solid #edf0f6; }
blockquote { margin: 0 0 6px; padding-left: 8px; border-left: 2px solid #8896d4; color: #33425e; line-height: 1.5; }
a { color: #3565d6; }
.kg-inspector-empty { display: flex; flex-direction: column; align-items: flex-start; justify-content: center; min-height: 100%; color: #7f8ba0; }
.kg-inspector-empty span { color: #596bd0; font-size: 32px; }
.kg-inspector-empty h3 { color: #253857; }
@media (max-width: 850px) { .kg-inspector { max-height: 320px; border-left: 0; border-top: 1px solid #e5eaf3; } }
</style>
