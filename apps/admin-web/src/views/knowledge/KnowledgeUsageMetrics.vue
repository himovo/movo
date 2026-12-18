<template>
  <div class="knowledge-usage" :title="t('knowledgeUsage.help')">
    <span><n-icon><ChatbubbleEllipsesOutline /></n-icon>{{ t('knowledgeUsage.questions') }} <strong>{{ usage?.questionCount || 0 }}</strong></span>
    <span><n-icon><EyeOutline /></n-icon>{{ t('knowledgeUsage.views') }} <strong>{{ usage?.viewCount || 0 }}</strong></span>
    <n-tooltip><template #trigger><n-icon class="usage-info" :aria-label="t('knowledgeUsage.help')" tabindex="0"><InformationCircleOutline /></n-icon></template>{{ t('knowledgeUsage.help') }}</n-tooltip>
  </div>
</template>

<script setup lang="ts">
import { NIcon, NTooltip } from 'naive-ui';
import { ChatbubbleEllipsesOutline, EyeOutline, InformationCircleOutline } from '@vicons/ionicons5';
import type { KnowledgeUsage } from '@/api/knowledge-usage';
import { t } from '@/composables/i18n';
defineProps<{ usage?: KnowledgeUsage }>();
</script>

<style scoped>
.knowledge-usage { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 16px; color: var(--text-color-3, #70809c); font-size: 12px; margin: 8px 0 12px; }
.knowledge-usage span { display: inline-flex; align-items: center; gap: 5px; }
.knowledge-usage strong { font-variant-numeric: tabular-nums; font-weight: 600; color: var(--text-color-2, #40516e); }
.usage-info { cursor: help; }
</style>
