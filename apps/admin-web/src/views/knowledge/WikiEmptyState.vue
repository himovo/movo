<template>
  <div class="empty-wrap">
    <div class="empty-card">
      <div class="empty-icon"><n-icon :component="icon" :size="30" /></div>
      <p class="empty-eyebrow">{{ t('wiki.emptyEyebrow') }}</p>
      <h2>{{ t(`wiki.emptyState.${mode}.title`) }}</h2>
      <p class="empty-description">{{ t(`wiki.emptyState.${mode}.description`) }}</p>
      <div class="empty-actions">
        <n-button v-if="mode === 'disabled'" type="primary" @click="emit('settings')"><template #icon><n-icon><SettingsOutline /></n-icon></template>{{ t('wiki.emptyAction.settings') }}</n-button>
        <n-button v-else-if="mode === 'noDocuments'" type="primary" @click="emit('documents')"><template #icon><n-icon><ArrowForwardOutline /></n-icon></template>{{ t('wiki.emptyAction.documents') }}</n-button>
        <n-button v-else-if="mode === 'generating'" secondary @click="emit('refresh')"><template #icon><n-icon><RefreshOutline /></n-icon></template>{{ t('wiki.refresh') }}</n-button>
        <n-button v-else type="primary" @click="emit('backfill')"><template #icon><n-icon><CloudUploadOutline /></n-icon></template>{{ t('wiki.emptyAction.backfill') }}</n-button>
      </div>
      <div class="empty-progress">
        <div :class="{ current: mode === 'disabled' }"><span>1</span>{{ t('wiki.emptyStep.configure') }}</div>
        <div :class="{ current: mode === 'noDocuments' || mode === 'ready' || mode === 'failed' }"><span>2</span>{{ t('wiki.emptyStep.documents') }}</div>
        <div :class="{ current: mode === 'generating' }"><span>3</span>{{ t('wiki.emptyStep.generate') }}</div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { NButton, NIcon } from 'naive-ui';
import { AlertCircleOutline, ArrowForwardOutline, BookOutline, CloudUploadOutline, DocumentsOutline, HourglassOutline, RefreshOutline, SettingsOutline } from '@vicons/ionicons5';
import { t } from '@/composables/i18n';

type Mode = 'disabled' | 'noDocuments' | 'ready' | 'generating' | 'failed';
const props = defineProps<{ mode: Mode }>();
const emit = defineEmits<{ settings: []; documents: []; backfill: []; refresh: [] }>();
const icon = computed(() => ({
  disabled: BookOutline,
  noDocuments: DocumentsOutline,
  ready: BookOutline,
  generating: HourglassOutline,
  failed: AlertCircleOutline,
})[props.mode]);
</script>

<style scoped>
.empty-wrap { min-height: 0; height: 100%; display: flex; align-items: center; justify-content: center; padding: 24px; box-sizing: border-box; }
.empty-card { width: min(100%, 620px); text-align: center; }
.empty-icon { width: 70px; height: 70px; margin: 0 auto 20px; display: flex; align-items: center; justify-content: center; border-radius: 20px; color: #3867f6; background: #edf2ff; }
.empty-eyebrow { margin: 0 0 10px; color: #6076b6; font-size: 12px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; }
h2 { margin: 0; color: #202d46; font-size: 25px; line-height: 1.35; }
.empty-description { max-width: 520px; margin: 13px auto 22px; color: #718099; font-size: 14px; line-height: 1.8; }
.empty-actions { display: flex; justify-content: center; gap: 10px; }
.empty-actions :deep(.n-button) { min-width: 136px; }
.empty-progress { margin-top: 56px; padding-top: 20px; border-top: 1px solid #edf0f5; display: flex; justify-content: center; gap: clamp(12px, 3vw, 36px); color: #9ca7b8; font-size: 12px; }
.empty-progress > div { display: flex; align-items: center; gap: 7px; white-space: nowrap; }
.empty-progress span { width: 21px; height: 21px; display: inline-flex; align-items: center; justify-content: center; border: 1px solid #cbd3df; border-radius: 50%; font-size: 11px; }
.empty-progress .current { color: #3867f6; font-weight: 600; }
.empty-progress .current span { color: #fff; background: #3867f6; border-color: #3867f6; }
@media (max-width: 600px) { .empty-wrap { min-height: 360px; padding: 28px 18px; } h2 { font-size: 21px; } .empty-progress { gap: 10px; flex-wrap: wrap; margin-top: 30px; } }
</style>
