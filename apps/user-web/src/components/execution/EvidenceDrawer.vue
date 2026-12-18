<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import EvidenceSourceBadges from './EvidenceSourceBadges.vue'
import { combinedChannels } from '../../features/execution-v3/domain/evidenceCitations'
import type { EvidenceBundleItem, EvidenceSourceItem } from '../../features/execution-v3/domain/delivery'
import { evidenceSourceStats, type EvidenceSourceGroup } from '../../features/execution-v3/domain/evidenceSourceGroups'
import { t } from '../../composables/i18n'

const props = defineProps<{
  open: boolean
  bundle: EvidenceBundleItem | null
  embedded?: boolean
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'open-source', source: EvidenceSourceItem): void
}>()

const sources = computed(() => props.bundle?.sources || [])
const sourceStats = computed(() => evidenceSourceStats(sources.value))
const displaySummary = computed(() => t('evidence.source_count', { count: sourceStats.value.total }))

function sourceToOpen(group: EvidenceSourceGroup): EvidenceSourceItem {
  return group.sources.find(source => source.citation_status === 'cited') || group.primary
}

function sourceLabel(item: EvidenceSourceItem): string {
  const type = String(item.source_type || '')
  if (type === 'web') return item.source_name || t('evidence.web_source')
  if (type === 'document') return item.source_name || t('evidence.document_source')
  return item.source_name || t('evidence.internal_source')
}

function typeBadge(item: EvidenceSourceItem): string {
  const type = String(item.source_type || '')
  if (type === 'external_knowledge') return t('evidence.external_knowledge')
  if (type === 'web') return t('evidence.web')
  if (type === 'document') return t('evidence.document')
  return t('evidence.internal')
}

function canOpenSource(item: EvidenceSourceItem): boolean {
  return Boolean((item.document_id && item.chunk_id) || item.source_url)
}

function openSource(item: EvidenceSourceItem) {
  if (item.document_id && item.chunk_id) {
    emit('open-source', item)
    return
  }
  const url = item.source_url
  if (url && /^https?:\/\//i.test(url)) {
    window.open(url, '_blank', 'noopener,noreferrer')
  }
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && props.open) emit('close')
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <Teleport to="body" :disabled="embedded">
    <div v-if="open && bundle" :class="[embedded ? 'absolute' : 'fixed desktop-modal-below-chrome', 'inset-0 z-50']">
      <button
        type="button"
        class="absolute inset-0 h-full w-full cursor-default bg-slate-950/20"
        :aria-label="t('ui.close')"
        @click="emit('close')"
      ></button>

      <aside
        class="absolute right-0 top-0 flex h-full w-full max-w-full flex-col bg-white shadow-2xl sm:w-[480px]"
        role="dialog"
        aria-modal="true"
        :aria-label="t('evidence.drawer_title')"
      >
        <header class="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4">
          <div>
            <h2 class="text-base font-semibold text-slate-950">{{ t('evidence.drawer_title') }}</h2>
            <p class="mt-1 text-sm leading-6 text-slate-600">
              {{ displaySummary }}
            </p>
          </div>
          <button
            type="button"
            class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
            :aria-label="t('ui.close')"
            @click="emit('close')"
          >
            <svg viewBox="0 0 24 24" class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
              <path d="M18 6 6 18"></path>
              <path d="m6 6 12 12"></path>
            </svg>
          </button>
        </header>

        <div class="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-5 py-4">
          <div v-if="sourceStats.groups.length" class="space-y-3">
            <article v-for="group in sourceStats.groups" :key="group.key" class="min-w-0 rounded-xl border border-slate-200 p-4">
              <h3 class="break-words text-sm font-semibold leading-6 text-slate-950 [overflow-wrap:anywhere]">{{ group.primary.title || sourceLabel(group.primary) }}</h3>
              <div class="mt-1 text-xs text-slate-500">{{ typeBadge(group.primary) }}</div>
              <div v-if="combinedChannels(group.sources).length" class="mt-3 flex flex-wrap items-center gap-2">
                <span class="text-xs text-slate-500">{{ t('evidence.retrieved_via') }}</span>
                <EvidenceSourceBadges :source="{ ...group.primary, retrieval_channels: combinedChannels(group.sources) }" />
              </div>
              <button
                v-if="canOpenSource(sourceToOpen(group))"
                type="button"
                class="mt-3 inline-flex min-h-10 items-center gap-2 rounded-md text-sm font-medium text-blue-600 hover:text-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
                @click="openSource(sourceToOpen(group))"
              >
                <svg viewBox="0 0 24 24" class="h-4 w-4 shrink-0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M14 3h7v7M10 14 21 3M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5" />
                </svg>
                {{ t('evidence.open_source') }}
              </button>
            </article>
          </div>
          <p v-else class="py-8 text-center text-sm text-slate-400">{{ t('evidence.no_sources') }}</p>
        </div>
      </aside>
    </div>
  </Teleport>
</template>
