<template>
  <div v-if="page" class="wiki-article">
    <div class="wiki-kicker">{{ t(`wiki.${page.kind}`) }}</div>
    <div class="wiki-heading">
      <h1>{{ page.kind === 'index' ? t('wiki.title') : page.title }}</h1>
      <div v-if="page.kind !== 'index'" class="wiki-heading-actions">
        <component :is="ProductDerivedPermissions" v-if="ProductDerivedPermissions" kind="wiki" :resource-id="page.id" />
        <WikiPageReferences :page="page" :link-titles="linkTitles" :document-names="documentNames" @open="emit('open', $event)" @updated="emit('updated', $event)" />
        <n-button size="small" secondary @click="startEdit">{{ t('wiki.edit') }}</n-button>
      </div>
    </div>
    <KnowledgeUsageMetrics v-if="page.kind !== 'index'" :usage="page.usage" />
    <p class="wiki-description">{{ page.kind === 'index' ? t('wiki.indexDescription') : page.description }}</p>
    <n-alert v-if="page.reviewRequired" type="warning" :title="t('wiki.reviewRequired')" />
    <div v-if="page.kind !== 'index'" class="wiki-body"><NativeDocumentPreview kind="markdown" :content="page.body" :inline-links="inlineLinks" @link-click="emit('open', $event)" /></div>
    <n-modal v-model:show="editing" preset="card" :title="t('wiki.edit')" style="max-width: 760px">
      <n-space vertical>
        <n-input v-model:value="draft.title" :placeholder="t('wiki.title')" />
        <n-input v-model:value="draft.description" type="textarea" :autosize="{ minRows: 2, maxRows: 4 }" />
        <n-input v-model:value="aliasText" :placeholder="t('wiki.aliases')" />
        <n-input v-model:value="draft.body" type="textarea" :autosize="{ minRows: 10, maxRows: 22 }" />
        <n-space justify="end"><n-button @click="editing = false">{{ t('wiki.cancel') }}</n-button><n-button type="primary" :loading="saving" @click="save">{{ t('wiki.save') }}</n-button></n-space>
      </n-space>
    </n-modal>
  </div>
  <div v-else class="wiki-placeholder">{{ t('wiki.selectPage') }}</div>
</template>

<script setup lang="ts">
import KnowledgeUsageMetrics from './KnowledgeUsageMetrics.vue';
import { computed, ref, watch } from 'vue';
import { NAlert, NButton, NInput, NModal, NSpace, useMessage } from 'naive-ui';
import { t } from '@/composables/i18n';
import NativeDocumentPreview from '@/components/NativeDocumentPreview.vue';
import { editWikiPage, fetchWikiPage, type WikiPage } from '@/api/knowledge-wiki';
import WikiPageReferences from './WikiPageReferences.vue';
import product from '@movo-admin-product-extension';
const ProductDerivedPermissions = product.derivedKnowledgePermissions;

const props = defineProps<{ page: WikiPage | null; linkTitles: Record<string, string>; documentNames: Record<string, string> }>();
const emit = defineEmits<{ open: [id: string]; updated: [page: WikiPage] }>();
const message = useMessage();
const inlineLinks = computed(() => props.page?.linkTargets || (props.page?.links || []).map(id => ({ id, title: props.page?.linkTitles?.[id] || props.linkTitles[id] || '' })).filter(item => item.title));
const editing = ref(false);
const saving = ref(false);
const draft = ref({ title: '', description: '', body: '', aliases: [] as string[] });
const aliasText = ref('');
watch(() => props.page?.id, () => { editing.value = false; });
function startEdit() {
  if (!props.page) return;
  draft.value = { title: props.page.title, description: props.page.description, body: props.page.body, aliases: [...props.page.aliases] };
  aliasText.value = props.page.aliases.join(', ');
  editing.value = true;
}
async function save() {
  if (!props.page) return;
  saving.value = true;
  try { await editWikiPage(props.page.id, { ...draft.value, aliases: aliasText.value.split(',').map(value => value.trim()).filter(Boolean) }); emit('updated', await fetchWikiPage(props.page.id)); editing.value = false; message.success(t('wiki.saved')); }
  catch { message.error(t('wiki.failed')); }
  finally { saving.value = false; }
}
</script>

<style scoped>
.wiki-article { max-width: 960px; padding: 8px 20px 60px; }
.wiki-kicker { color: #667eea; font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: .08em; }
.wiki-heading { display: flex; align-items: center; justify-content: space-between; gap: 20px; }
.wiki-heading-actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
.wiki-heading h1 { margin: 10px 0; font-size: 28px; }
.wiki-description { color: #6b7280; line-height: 1.7; }
.wiki-body { line-height: 1.9; margin: 18px 0; }
.wiki-body :deep(.native-preview) { height: auto; min-height: 0; overflow: visible; padding: 0; }
.wiki-placeholder { color: #8b94a4; padding: 80px 30px; text-align: center; }
@media (max-width: 700px) { .wiki-heading { align-items: flex-start; flex-direction: column; gap: 8px; } .wiki-heading h1 { margin-bottom: 0; } .wiki-article { padding: 8px 0 40px; } }
</style>
