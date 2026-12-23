<template>
  <n-drawer v-model:show="visible" width="min(760px, 100vw)" placement="right" class="token-turn-drawer">
    <n-drawer-content v-if="row && results" :title="title" closable :native-scrollbar="false">
      <nav class="request-nav">
        <div class="nav-controls">
          <n-button size="small" secondary :disabled="loading || position <= 1" @click="move(-1)">
            <template #icon>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="m15 18-6-6 6-6" />
              </svg>
            </template>
            {{ t('turns.prev') }}
          </n-button>
          <span class="nav-position">{{ t('turns.position', { n: position, total: results.total }) }}</span>
          <n-button size="small" secondary icon-placement="right" :disabled="loading || position >= results.total" @click="move(1)">
            <template #icon>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="m9 18 6-6-6-6" />
              </svg>
            </template>
            {{ t('turns.next') }}
          </n-button>
        </div>
        <span class="nav-hint">{{ t('tokenStats.keyboardNav') }}</span>
      </nav>

      <n-spin :show="loading">
        <div :key="row.requestId" class="chat-history-flow">
          <section class="meta-card">
            <div class="meta-top">
              <div class="meta-user">
                <span class="meta-avatar" aria-hidden="true">{{ userInitial }}</span>
                <div class="meta-user-info">
                  <strong>{{ row.userName || t('legacy.unknown_user') }}</strong>
                  <span>{{ row.departmentName || t('legacy.no_dept') }} · {{ formatAdminDateTime(row.createdAt, '—') }}</span>
                </div>
              </div>
              <div class="meta-tags">
                <n-tag size="small" :bordered="false" round :type="row.category === 'conversation' ? 'info' : 'default'">
                  {{ usageLabel(row) }}
                </n-tag>
                <n-tag size="small" :bordered="false" round :type="statusTagType(row.status)">
                  {{ statusLabel(row.status) }}
                </n-tag>
              </div>
            </div>
            <div v-if="row.modelName || row.durationMs > 0" class="meta-chips">
              <span v-if="row.modelName" class="meta-chip mono" :title="row.modelName">{{ row.modelName }}</span>
              <span v-if="row.durationMs > 0" class="meta-chip">{{ formatDuration(row.durationMs) }}</span>
            </div>
          </section>

          <TurnUsage
            v-if="results.permissions.calls"
            :row="row"
            :expanded="expanded || !row.userRequestId"
            :model="query.modelName"
          />
          <div v-else class="simple-total-card">
            <span>{{ t('turns.total') }}</span>
            <strong>{{ row.totalTokens.toLocaleString() }}</strong>
          </div>

          <div v-if="error" class="notice-box notice-error">
            {{ t('legacy.failed_to_load_chat_details') }}
          </div>
          <div
            v-else-if="row.category === 'conversation' && (!row.userRequestId || (history && history.match !== 'exact'))"
            class="notice-box"
          >
            {{ t('turns.' + (history?.match || 'unlinked')) }}
          </div>

          <section v-if="history?.messages?.length" class="messages-section">
            <div class="section-label">{{ t('tokenStats.conversationHistory') }}</div>
            <article
              v-for="msg in history.messages"
              :key="msg.id"
              :class="['message-bubble', msg.role === 'user' ? 'bubble-user' : 'bubble-assistant']"
            >
              <header class="bubble-header">
                <div class="bubble-header-left">
                  <span class="role-badge">{{ t(msg.role === 'user' ? 'legacy.user' : 'legacy.assistant') }}</span>
                  <span class="msg-time">{{ formatAdminDateTime(msg.createdAt, '—') }}</span>
                </div>
                <button
                  v-if="msg.content"
                  type="button"
                  class="copy-btn"
                  @click="copyContent(msg.id, msg.content)"
                >
                  {{ copiedId === msg.id ? t('tokenStats.copied') : t('tokenStats.copy') }}
                </button>
              </header>
              <div v-if="msg.role === 'assistant'" class="markdown-body" v-html="renderMarkdown(msg.content)" />
              <div v-else class="user-text-content">{{ msg.content }}</div>
              <div v-if="msg.attachments?.length" class="attachment-list">
                <div v-for="(file, i) in msg.attachments" :key="i" class="attachment">
                  <span class="attachment-kind">{{ ['file', 'image'].includes(file.kind) ? t('audit.' + file.kind) : file.kind.toUpperCase() }}</span>
                  <span class="attachment-name">{{ file.name || t('legacy.unnamed_document') }}</span>
                  <small v-if="file.size">{{ Math.ceil(file.size / 1024).toLocaleString() }} KB</small>
                </div>
              </div>
            </article>
            <div
              v-if="!history.messages.some(m => m.role === 'assistant' && (m.content || m.attachments.length))"
              class="notice-box"
            >
              {{ t('turns.noReply') }}
            </div>
          </section>
        </div>
      </n-spin>
    </n-drawer-content>
  </n-drawer>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { useMessage } from 'naive-ui';
import { formatAdminDateTime } from '@/composables/adminTimezone';
import { t } from '@/composables/i18n';
import {
  fetchRequestHistory,
  fetchTokenStats,
  type RequestHistory,
  type TokenStatsPage,
  type TokenStatsQuery,
} from '@/api/token-stats';
import { requestLabel, statusLabel, usageLabel } from './usageCategory';
import { renderMarkdown } from './turnMarkdown';
import TurnUsage from './TurnUsage.vue';

const message = useMessage();
const visible = ref(false);
const expanded = ref(false);
const loading = ref(false);
const error = ref(false);
const copiedId = ref<string | null>(null);
const results = shallowRef<TokenStatsPage>();
const history = shallowRef<RequestHistory>();
const index = ref(0);
const row = computed(() => results.value?.items[index.value]);
const position = computed(() => (results.value?.offset || 0) + index.value + 1);
const title = computed(() => {
  const label = row.value ? requestLabel(row.value) : '';
  return label.length > 48 ? label.slice(0, 48) + '…' : label;
});
const userInitial = computed(() => {
  const name = (row.value?.userName || '').trim();
  return name ? name.slice(0, 1).toUpperCase() : '?';
});

let query: TokenStatsQuery = {};
let sequence = 0;
let copyTimer: ReturnType<typeof setTimeout> | undefined;

function statusTagType(value: string) {
  const key = String(value || '');
  if (key === 'completed') return 'success';
  if (key === 'user_cancelled') return 'warning';
  return 'error';
}

function formatDuration(ms: number) {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

async function copyContent(id: string, text: string) {
  try {
    await navigator.clipboard.writeText(text);
    copiedId.value = id;
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      if (copiedId.value === id) copiedId.value = null;
    }, 1600);
  } catch {
    // Ignore clipboard failure silently.
  }
}

function open(data: TokenStatsPage, applied: TokenStatsQuery, id: string, calls: boolean) {
  const i = data.items.findIndex((item) => item.requestId === id);
  if (i < 0) return;
  query = { ...applied };
  expanded.value = calls;
  visible.value = true;
  void select(data, i);
}
defineExpose({ open });

async function select(data: TokenStatsPage, i: number) {
  const current = ++sequence;
  results.value = data;
  index.value = i;
  history.value = undefined;
  error.value = false;
  loading.value = false;
  const item = data.items[i];
  if (!item.userRequestId || !data.permissions.content) return;
  loading.value = true;
  try {
    const response = await fetchRequestHistory(item.requestId);
    if (sequence === current) history.value = response;
  } catch {
    if (sequence === current) error.value = true;
  } finally {
    if (sequence === current) loading.value = false;
  }
}

async function move(direction: number) {
  const data = results.value;
  if (!data || loading.value) return;
  const next = index.value + direction;
  if (data.items[next]) return select(data, next);
  const current = ++sequence;
  loading.value = true;
  try {
    // Include the entry row in the new window to detect shifting page boundaries.
    const target = position.value - 1 + direction;
    const offset = direction > 0 ? target - 1 : Math.max(0, target - 19);
    const windowData = await fetchTokenStats({ ...query, offset, limit: 21 });
    if (sequence !== current) return;
    const i = target - offset;
    if (!windowData.items[i] || windowData.items[i - direction]?.requestId !== row.value?.requestId) {
      message.warning(t('audit.changed'));
      return;
    }
    return select(windowData, i);
  } catch {
    if (sequence === current) message.error(t('legacy.failed_to_load_chat_details'));
  } finally {
    if (sequence === current) loading.value = false;
  }
}

function handleKeydown(event: KeyboardEvent) {
  if (!visible.value || loading.value) return;
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
  const target = event.target as HTMLElement | null;
  if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
  if (event.key === 'ArrowLeft' && position.value > 1) {
    event.preventDefault();
    void move(-1);
  } else if (event.key === 'ArrowRight' && results.value && position.value < results.value.total) {
    event.preventDefault();
    void move(1);
  }
}

watch(visible, (show) => {
  if (show) {
    window.addEventListener('keydown', handleKeydown);
  } else {
    window.removeEventListener('keydown', handleKeydown);
  }
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown);
  clearTimeout(copyTimer);
});
</script>

<style scoped src="./tokenTurnDrawer.css"></style>
