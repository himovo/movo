<script setup lang="ts">
import { NCheckboxGroup } from 'naive-ui';
import { computed, watch } from 'vue';
import { t } from '@/composables/i18n';
import MediaRateFields from './MediaRateFields.vue';
import { customFields, defaults, type Media } from './media';
const props = defineProps<{ caps: string[]; provider?: string }>();
const media = defineModel<Media>({ required: true });
const video = computed(() => props.caps.includes('video_generation'));
function resetOperations() {
  const options = media.value.video;
  if (options) {
    options.operations = [];
    options.temporaryUpload = false;
  }
}
const protocols = computed(() => [
  { value: 'dashscope', label: 'DashScope Video API' },
  { value: 'openai', label: 'OpenAI Videos API' },
  { value: 'custom', label: t('media.custom') },
]);
watch(
  [video, media],
  () => {
    if (video.value && !media.value.video)
      media.value.video = defaults(props.provider === 'qwen' ? 'dashscope' : 'openai');
  },
  { immediate: true },
);
</script>
<template>
  <div class="media-fields">
    <MediaRateFields v-if="caps.includes('image_generation')" v-model="media.imageRate" kind="image" />
    <template v-if="video && media.video">
      <section class="video">
        <div class="grid">
          <n-form-item :label="t('media.protocol')" required
            ><n-select v-model:value="media.video.protocol" :options="protocols" @update:value="resetOperations"
          /></n-form-item>
          <n-form-item :label="t('media.resolution')"
            ><n-input v-model:value="media.video.resolution" placeholder="720P / 1280x720"
          /></n-form-item>
          <n-form-item :label="t('media.duration')"
            ><n-input-number
              v-model:value="media.video.duration"
              :min="1"
              :max="media.video.maxDuration"
              :placeholder="t('media.optional')"
          /></n-form-item>
          <n-form-item :label="t('media.ratio')"
            ><n-input v-model:value="media.video.ratio" placeholder="16:9"
          /></n-form-item>
        </div>
        <n-checkbox v-model:checked="media.video.firstFrame">{{ t('media.frame') }}</n-checkbox>
        <div v-if="media.video.protocol !== 'openai'" class="operations">
          <strong>{{ t('media.operations') }}</strong>
          <n-checkbox-group v-model:value="media.video.operations">
            <n-space>
              <n-checkbox v-for="mode in ['edit', 'reference', 'extend']" :key="mode" :value="mode">
                {{ t('media.' + mode) }}
              </n-checkbox>
            </n-space>
          </n-checkbox-group>
          <small>{{ t('media.operationsHelp') }}</small>
          <template v-if="media.video.operations?.length && media.video.protocol === 'dashscope'">
            <n-checkbox v-model:checked="media.video.temporaryUpload">{{ t('media.temporaryUpload') }}</n-checkbox>
            <small>{{ t('media.uploadHelp') }}</small>
          </template>
        </div>
        <n-collapse style="margin-top: 14px"
          ><n-collapse-item :title="t('media.advanced')">
            <div class="grid">
              <n-form-item
                v-for="key in ['maxDuration', 'interval', 'timeout'] as const"
                :key="key"
                :label="t('media.' + key)"
              >
                <n-input-number
                  v-model:value="media.video[key]"
                  :min="key === 'timeout' ? 60 : key === 'interval' ? 3 : 1"
                />
              </n-form-item>
              <template v-if="media.video.protocol === 'custom'">
                <n-form-item v-for="(_, key) in customFields" :key="key" :label="t('media.' + key)">
                  <n-input v-model:value="media.video[key]" />
                </n-form-item>
              </template>
            </div>
            <n-form-item :label="t('media.extra')"
              ><n-input type="textarea" v-model:value="media.video.extra" placeholder="{}"
            /></n-form-item> </n-collapse-item
        ></n-collapse>
      </section>
      <MediaRateFields v-model="media.videoRate" kind="video" />
    </template>
  </div>
</template>
<style scoped>
.media-fields {
  display: grid;
  gap: 12px;
}
.operations { display: grid; gap: 8px; margin-top: 14px; }
.operations small { color: #64748b; }
.video {
  padding: 16px;
  background: #f7f9fd;
  border: 1px solid #e3e8f2;
  border-radius: 12px;
}
.grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  column-gap: 16px;
}
@media (max-width: 600px) {
  .grid {
    grid-template-columns: 1fr;
  }
}
</style>
