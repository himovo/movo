<template>
  <n-button size="small" secondary @click="openDrawer">
    <template #icon><n-icon><InformationCircleOutline /></n-icon></template>
    {{ t('wiki.references') }}
  </n-button>
  <n-drawer v-model:show="visible" placement="right" width="min(480px, 100vw)">
    <n-drawer-content :title="t('wiki.references')" closable>
      <n-tabs v-model:value="activeTab" type="line" animated>
        <n-tab-pane name="related" :tab="t('wiki.related')">
          <div v-if="page.links.length" class="reference-list">
            <button v-for="id in page.links" :key="id" type="button" class="reference-link" @click="openRelated(id)">
              <n-icon><LinkOutline /></n-icon>
              <span>{{ page.linkTitles?.[id] || linkTitles[id] || id }}</span>
            </button>
          </div>
          <n-empty v-else :description="t('wiki.noRelated')" />
        </n-tab-pane>
        <n-tab-pane name="sources" :tab="t('wiki.sources')">
          <div v-if="page.sources.length" class="reference-list">
            <div v-for="source in page.sources" :key="source.documentId" class="source-item">
              <router-link class="source-title" :to="`/knowledge/documents/${source.documentId}`">
                <n-icon><DocumentTextOutline /></n-icon>
                <span>{{ documentNames[source.documentId] || source.documentId }}</span>
              </router-link>
              <div v-if="source.chunkIds.length" class="source-chunks">
                <router-link v-for="chunkId in source.chunkIds.slice(0, expandedSources.has(source.documentId) ? undefined : 8)" :key="chunkId" :to="{ path: `/knowledge/documents/${source.documentId}`, query: { chunkId } }">{{ chunkId }}</router-link>
                <n-button v-if="source.chunkIds.length > 8 && !expandedSources.has(source.documentId)" text type="primary" size="tiny" @click="expandSource(source.documentId)">{{ t('wiki.showAllChunks') }}</n-button>
              </div>
            </div>
          </div>
          <n-empty v-else :description="t('wiki.noSources')" />
        </n-tab-pane>
        <n-tab-pane name="history" :tab="t('wiki.history')">
          <div v-if="historyLoading" class="history-loading"><n-spin size="small" /></div>
          <div v-else-if="revisions.length" class="reference-list">
            <div v-for="revision in revisions" :key="revision.id" class="revision-item">
              <div class="revision-details">
                <strong>{{ revision.at?.slice(0, 19).replace('T', ' ') }}</strong>
                <span>{{ revision.reason }}</span>
              </div>
              <n-button size="tiny" text type="primary" @click="restore(revision.id)">{{ t('wiki.restore') }}</n-button>
            </div>
          </div>
          <n-empty v-else :description="t('wiki.noHistory')" />
        </n-tab-pane>
      </n-tabs>
    </n-drawer-content>
  </n-drawer>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue';
import { NButton, NDrawer, NDrawerContent, NEmpty, NIcon, NSpin, NTabPane, NTabs, useMessage } from 'naive-ui';
import { DocumentTextOutline, InformationCircleOutline, LinkOutline } from '@vicons/ionicons5';
import { t } from '@/composables/i18n';
import { fetchWikiPage, fetchWikiRevisions, restoreWikiRevision, type WikiPage, type WikiRevision } from '@/api/knowledge-wiki';

type ReferenceTab = 'related' | 'sources' | 'history';
const props = defineProps<{ page: WikiPage; linkTitles: Record<string, string>; documentNames: Record<string, string> }>();
const emit = defineEmits<{ open: [id: string]; updated: [page: WikiPage] }>();
const message = useMessage();
const visible = ref(false);
const activeTab = ref<ReferenceTab>('related');
const revisions = ref<WikiRevision[]>([]);
const historyLoaded = ref(false);
const historyLoading = ref(false);
const expandedSources = ref<Set<string>>(new Set());
let historyRequest = 0;

watch(() => props.page.id, () => {
  historyRequest += 1;
  visible.value = false;
  revisions.value = [];
  historyLoaded.value = false;
  historyLoading.value = false;
  expandedSources.value = new Set();
});
watch(activeTab, tab => { if (visible.value && tab === 'history') void loadHistory(); });

function openDrawer() {
  activeTab.value = props.page.links.length ? 'related' : props.page.sources.length ? 'sources' : 'history';
  visible.value = true;
  if (activeTab.value === 'history') void loadHistory();
}
function openRelated(id: string) { visible.value = false; emit('open', id); }
function expandSource(id: string) { expandedSources.value = new Set([...expandedSources.value, id]); }
async function loadHistory(force = false) {
  if (historyLoading.value || (historyLoaded.value && !force)) return;
  const pageId = props.page.id;
  const request = ++historyRequest;
  historyLoading.value = true;
  try {
    const result = await fetchWikiRevisions(pageId);
    if (request === historyRequest) { revisions.value = result; historyLoaded.value = true; }
  } catch { if (request === historyRequest) message.error(t('wiki.failed')); }
  finally { if (request === historyRequest) historyLoading.value = false; }
}
async function restore(id: string) {
  const pageId = props.page.id;
  try {
    await restoreWikiRevision(pageId, id);
    const updated = await fetchWikiPage(pageId);
    if (props.page.id === pageId) { emit('updated', updated); await loadHistory(true); }
    message.success(t('wiki.saved'));
  } catch { message.error(t('wiki.failed')); }
}
</script>

<style scoped>
.reference-list { display: flex; flex-direction: column; gap: 8px; padding-top: 8px; }
.reference-link { display: flex; align-items: center; gap: 10px; width: 100%; padding: 11px 12px; border: 1px solid #e7eaf0; border-radius: 8px; background: #fff; color: #3057b8; font: inherit; text-align: left; cursor: pointer; }
.reference-link:hover { background: #f5f7ff; }
.reference-link span, .source-title span { min-width: 0; overflow-wrap: anywhere; }
.source-item { padding: 12px; border: 1px solid #e7eaf0; border-radius: 8px; }
.source-title { display: flex; align-items: center; gap: 8px; font-weight: 600; text-decoration: none; }
.source-chunks { display: flex; flex-wrap: wrap; gap: 8px; padding-top: 10px; font-size: 12px; }
.source-chunks a { overflow-wrap: anywhere; }
.revision-item { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 10px 0; border-bottom: 1px solid #eef0f4; }
.revision-details { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.revision-details span { color: #7f899b; overflow-wrap: anywhere; }
.history-loading { display: flex; justify-content: center; padding: 40px; }
</style>
