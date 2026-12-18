<template>
  <n-modal :show="show" preset="card" :title="t('wiki.organize.title')" style="max-width: 500px" @update:show="value => { if (!value) emit('close'); }">
    <div class="organize-intro">
      <n-icon size="22"><GitNetworkOutline /></n-icon>
      <p>{{ t('wiki.organize.description') }}</p>
    </div>
    <ul class="organize-list">
      <li>{{ t('wiki.organize.place') }}</li>
      <li>{{ t('wiki.organize.cleanup') }}</li>
      <li>{{ t('wiki.organize.links') }}</li>
    </ul>
    <p class="organize-boundary">{{ t('wiki.organize.boundary') }}</p>
    <n-alert v-if="job" :type="job.status === 'failed' ? 'error' : job.status === 'ready' ? 'success' : 'info'" :title="t(`wiki.organize.status.${job.status}`)" class="organize-status">
      <span>{{ t(`wiki.organize.stage.${knownStage(job.stage)}`) }}</span>
      <p v-if="job.status === 'failed' && job.error" class="organize-error">{{ job.error }}</p>
    </n-alert>
    <div class="organize-actions">
      <n-button @click="emit('close')">{{ t('wiki.cancel') }}</n-button>
      <n-button type="primary" :loading="submitting" :disabled="job?.status === 'queued' || job?.status === 'running'" @click="submit">{{ t(job?.status === 'failed' ? 'wiki.organize.retry' : 'wiki.organize.start') }}</n-button>
    </div>
  </n-modal>
</template>

<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue';
import { NAlert, NButton, NIcon, NModal, useMessage } from 'naive-ui';
import { GitNetworkOutline } from '@vicons/ionicons5';
import { t } from '@/composables/i18n';
import { fetchWikiTreeJobStatus, rebuildWikiTree, type WikiTreeJob } from '@/api/knowledge-wiki';

const props = defineProps<{ show: boolean }>();
const emit = defineEmits<{ close: []; completed: [] }>();
const message = useMessage();
const job = ref<WikiTreeJob | null>(null);
const submitting = ref(false);
const stages = new Set(['queued', 'retrying', 'reconciling', 'placing', 'linking', 'ready', 'failed']);
let timer: number | null = null;
let lastCompletedId = '';
function knownStage(stage: string) { return stages.has(stage) ? stage : 'queued'; }
async function refresh() {
  try {
    const next = await fetchWikiTreeJobStatus();
    job.value = next;
    if (next?.status === 'ready' && next.jobId !== lastCompletedId) {
      lastCompletedId = next.jobId;
      emit('completed');
    }
  } catch { message.error(t('wiki.loadingFailed')); }
}
async function submit() {
  submitting.value = true;
  try {
    const result = await rebuildWikiTree();
    job.value = { jobId: result.jobId, status: 'queued', stage: 'queued', error: '' };
    await refresh();
  } catch { message.error(t('wiki.failed')); }
  finally { submitting.value = false; }
}
watch(() => props.show, value => {
  if (timer !== null) window.clearInterval(timer);
  timer = null;
  if (value) { void refresh(); timer = window.setInterval(() => { void refresh(); }, 4000); }
});
onUnmounted(() => { if (timer !== null) window.clearInterval(timer); });
</script>

<style scoped>
.organize-intro { display: flex; align-items: flex-start; gap: 10px; color: #263751; }
.organize-intro :deep(.n-icon) { flex: none; color: #3867f6; margin-top: 2px; }
.organize-intro p { margin: 0; line-height: 1.6; }
.organize-list { margin: 16px 0; padding-left: 38px; color: #53627e; line-height: 1.9; }
.organize-boundary { margin: 0; color: #7d8798; font-size: 12px; line-height: 1.6; }
.organize-status { margin-top: 18px; }
.organize-error { margin: 8px 0 0; overflow-wrap: anywhere; }
.organize-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 22px; }
</style>
