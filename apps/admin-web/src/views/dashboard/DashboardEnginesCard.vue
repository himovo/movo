<template>
  <n-card class="panel-card engines-card" :bordered="false">
    <template #header>
      <div class="panel-header">
        <span class="panel-title">
          <span class="sec-icon" aria-hidden="true"><n-icon :component="ServerOutline" /></span>
          <span>{{ t('capStats.enginesPanelTitle') }}</span>
        </span>
        <n-button quaternary size="tiny" @click="$emit('navigate', '/settings/sandbox')">
          {{ t('legacy.settings') }} →
        </n-button>
      </div>
    </template>

    <div class="engine-blocks">
      <section class="engine-block">
        <div class="engine-head">
          <span class="engine-name"><n-icon :component="CubeOutline" class="eng-ico" />{{ t('capStats.sandboxSection') }}</span>
          <n-tag size="small" round :bordered="false" :type="sandbox.enabled && sandbox.healthy ? 'success' : 'default'">
            {{ !sandbox.enabled ? t('capStats.sandboxUnhealthy') : sandbox.healthy ? t('capStats.sandboxHealthy') : t('dash.sandboxDown') }}
          </n-tag>
        </div>
        <div class="kv-grid">
          <div class="kv-item">
            <span>{{ t('capStats.activeSlots') }}</span>
            <strong>{{ sandbox.running }} / {{ sandbox.capacity || '—' }}</strong>
          </div>
          <div class="kv-item">
            <span>{{ t('capStats.residentContainers') }}</span>
            <strong>{{ sandbox.residentContainers }} / {{ sandbox.pluginRuntimes }}</strong>
          </div>
          <div class="kv-item">
            <span>{{ t('capStats.scriptExecutions') }}</span>
            <strong>
              {{ sandbox.executionCalls }}
              <small v-if="sandbox.successRate !== null">({{ sandbox.successRate }}%)</small>
            </strong>
          </div>
          <div class="kv-item">
            <span>{{ t('capStats.skillBuilds') }}</span>
            <strong :class="{ alert: sandbox.skillFailed > 0 }">
              {{ sandbox.skillBuilds }} / {{ sandbox.skillFailed }}
            </strong>
          </div>
        </div>
      </section>

      <section class="engine-block">
        <div class="engine-head">
          <span class="engine-name"><n-icon :component="BookOutline" class="eng-ico" />{{ t('capStats.knowledgeSection') }}</span>
          <n-button text type="primary" size="tiny" @click="$emit('navigate', '/knowledge/documents')">
            {{ t('legacy.view_all') }}
          </n-button>
        </div>
        <div class="kv-grid">
          <div class="kv-item">
            <span>{{ t('capStats.indexedDocs') }}</span>
            <strong>{{ knowledge.documents.indexed }} <small>({{ knowledge.documents.organization }}/{{ knowledge.documents.personal }})</small></strong>
          </div>
          <div class="kv-item">
            <span>{{ t('capStats.docQueue') }}</span>
            <strong :class="{ alert: knowledge.documents.failed > 0 }">
              {{ knowledge.documents.processing }} / {{ knowledge.documents.failed }}
            </strong>
          </div>
          <div class="kv-item">
            <span>{{ t('capStats.wikiPagesHits') }}</span>
            <strong :class="{ alert: knowledge.wiki.failedJobs > 0 }">
              {{ knowledge.wiki.activePages }} / {{ knowledge.wiki.questionHits }}
            </strong>
          </div>
          <div class="kv-item">
            <span>{{ t('capStats.graphScale') }}</span>
            <strong :class="{ alert: knowledge.graph.failedJobs > 0 }">
              {{ knowledge.graph.nodes }} / {{ knowledge.graph.facts }}
            </strong>
          </div>
        </div>
      </section>
    </div>
  </n-card>
</template>

<script setup lang="ts">
import { BookOutline, CubeOutline, ServerOutline } from '@vicons/ionicons5';
import { t } from '@/composables/i18n';
import type { KnowledgeAnalyticsSummary, SandboxAnalyticsSummary } from '@/api/capability-analytics';

defineProps<{
  sandbox: SandboxAnalyticsSummary;
  knowledge: KnowledgeAnalyticsSummary;
}>();

defineEmits<{ navigate: [route: string] }>();
</script>

<style scoped>
.panel-card {
  border-radius: 12px;
  border: 1px solid #dfe7f3;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04);
}
.panel-card :deep(.n-card-header) {
  padding: 12px 18px 8px;
}
.panel-card :deep(.n-card__content) {
  padding: 0 18px 14px;
}
.panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.panel-title {
  color: #0f172a;
  font-size: 15px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  gap: 7px;
}
.sec-icon {
  width: 22px;
  height: 22px;
  border-radius: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  background: #ecfdf5;
  color: #059669;
}
.eng-ico {
  vertical-align: -2px;
  margin-right: 5px;
  color: #2563eb;
}
.engine-blocks {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.engine-block {
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid #e6edf7;
  background: #fafcff;
}
.engine-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}
.engine-name {
  color: #1e293b;
  font-size: 12.5px;
  font-weight: 700;
}
.kv-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px 12px;
}
.kv-item {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}
.kv-item span {
  color: #64748b;
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.kv-item strong {
  color: #0f172a;
  font-size: 13px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.kv-item strong small {
  color: #64748b;
  font-weight: 500;
  font-size: 11px;
}
.kv-item strong.alert {
  color: #dc2626;
}
</style>
