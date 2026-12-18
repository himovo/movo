<template>
  <div class="knowledge-question-options">
    <n-form-item :label="t('knowledgeRag.generateQuestions')">
      <div class="setting-control-stack">
        <n-switch v-model:value="settings.questionGeneration.enabled" />
        <div class="field-help">{{ t('knowledgeRag.generateQuestionsHelp') }}</div>
      </div>
    </n-form-item>
    <n-form-item v-if="settings.questionGeneration.enabled" :label="t('knowledgeRag.questionModel')">
      <ModelCapabilitySelect
        v-model="settings.questionGeneration.modelInstanceId"
        capability="chat"
        :placeholder="t('knowledgeRag.questionModel')"
      />
    </n-form-item>
    <n-form-item v-if="settings.questionGeneration.enabled" :label="t('knowledgeRag.questionCount')">
      <n-input-number v-model:value="settings.questionGeneration.questionCount" :min="1" :max="5" />
    </n-form-item>
  </div>
</template>

<script setup lang="ts">
import { t } from '@/composables/i18n';
import ModelCapabilitySelect from '@/components/models/ModelCapabilitySelect.vue';
import type { KnowledgeSettings } from '@/api/knowledge-settings';

defineProps<{ settings: KnowledgeSettings }>();
</script>

<style scoped>
.setting-control-stack {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  width: 100%;
  gap: 6px;
}

.field-help {
  color: #667085;
  font-size: 12px;
  line-height: 1.5;
}
</style>
