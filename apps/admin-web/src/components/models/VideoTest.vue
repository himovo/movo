<script setup lang="ts">
import { onUnmounted, ref } from 'vue';
import { apiClient } from '@/api/client';
import { t } from '@/composables/i18n';
const props = defineProps<{ id: string }>();
const prompt = ref(''),
  busy = ref(false),
  status = ref(''),
  url = ref('');
const taskId = ref('');
const canRetry = ref(false);
const retryError = ref(false);
let disposed = false;
onUnmounted(() => {
  disposed = true;
});
async function run(retry = false) {
  if ((!retry && !prompt.value.trim()) || busy.value) return;
  retryError.value = false;
  busy.value = true;
  url.value = '';
  try {
    if (retry) {
      await apiClient.post('/api/models/video-tests/' + taskId.value + '/retry-save');
      status.value = 'saving';
    } else {
      status.value = 'queued';
      const { data } = await apiClient.post('/api/models/instances/' + props.id + '/test-video', {
        prompt: prompt.value,
      });
      taskId.value = data.id;
    }
    while (!disposed) {
      const { data: job } = await apiClient.get('/api/models/video-tests/' + taskId.value);
      status.value = job.status;
      canRetry.value = job.can_retry_save;
      if (!['queued', 'submitting', 'running', 'saving'].includes(job.status)) {
        url.value = job.url || '';
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
  } catch {
    if (retry && status.value === 'save_failed') retryError.value = true;
    else status.value = 'uncertain';
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <n-alert type="warning" :bordered="false">{{ t('media.costWarning') }}</n-alert>
  <n-input v-model:value="prompt" type="textarea" :placeholder="t('modelGroup.testPrompt')" :maxlength="2000" />
  <n-button block type="primary" :loading="busy" :disabled="!id || !prompt.trim()" @click="run()">{{
    t('media.test')
  }}</n-button>
  <div v-if="status">{{ t('media.' + status) }}</div>
  <n-button v-if="status === 'save_failed' && canRetry" :disabled="busy" @click="run(true)">
    {{ t('media.retrySave') }}
  </n-button>
  <div v-if="retryError" role="alert">{{ t('media.retryError') }}</div>
  <video v-if="url" :src="url" controls playsinline style="width: 100%; border-radius: 12px" />
</template>
