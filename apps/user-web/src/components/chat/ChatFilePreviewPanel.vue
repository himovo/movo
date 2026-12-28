<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { t } from '../../composables/i18n'
import { authenticatedHeaders } from '../../api/authHeaders'
import { resolveArtifactIcon } from '../../registries'
import PdfDocumentViewer from '../knowledge/PdfDocumentViewer.vue'
import FilePreviewControls from './FilePreviewControls.vue'
import MarkdownFilePreview from './MarkdownFilePreview.vue'
import SvgFilePreview from './SvgFilePreview.vue'
import HtmlFilePreview from './HtmlFilePreview.vue'
import CodeFilePreview from './CodeFilePreview.vue'
import DesktopToolTabBar from '../desktop/DesktopToolTabBar.vue'
import type { DesktopToolLauncherKind, DesktopToolTab } from '../desktop/desktopToolTabs'
import type { ChatFilePreviewState } from '../../api/chatFilePreviews'
import type { DocumentInfo } from './types'
import { useDesktopToolPanelSize } from '../../composables/desktop/useDesktopToolPanelSize'

const props = defineProps<{
  open: boolean
  document: DocumentInfo | null
  state: ChatFilePreviewState | null
  text: string
  busy: boolean
  error: string
  embedded?: boolean
  tabs?: DesktopToolTab[]
  activeTool?: string | null
  availableTools?: DesktopToolLauncherKind[]
  locale?: 'zh' | 'en'
}>()
const emit = defineEmits<{ (e: 'close'): void; (e: 'retry'): void; (e: 'download'): void; (e: 'select-tab', id: string): void; (e: 'close-tab', id: string): void; (e: 'open-tab', kind: DesktopToolLauncherKind): void }>()
const panel = useDesktopToolPanelSize()
const fullscreen = ref(false)
const source = ref(false)
watch(() => props.state, () => { source.value = false })
const zoom = ref(1)
const pdfToolbarTarget = ref<HTMLElement | null>(null)
const usesPdfViewer = computed(() => props.state?.kind === 'pdf' || props.state?.kind === 'office')
function setZoom(value: number) {
  zoom.value = Math.min(2, Math.max(.5, Math.round(value * 10) / 10))
}
watch(() => [props.open, props.document], () => {
  fullscreen.value = false
  zoom.value = 1
})
function onKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || !props.open) return
  if (fullscreen.value) fullscreen.value = false
  else emit('close')
}
onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <Teleport to="body" :disabled="!fullscreen">
    <aside v-if="open && document" class="chat-file-pane relative flex h-full min-w-0 flex-none flex-col border-l border-slate-200 bg-white" :class="{ 'chat-file-pane-fullscreen': fullscreen }" :style="{ width: `min(${panel.width.value}, calc(100% - 480px))` }" role="region" :aria-label="t('chat.filePreview.title')">
      <button v-if="!fullscreen" type="button" class="chat-file-resize absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize bg-transparent hover:bg-blue-200/50" :aria-label="t('chat.filePreview.resize')" @pointerdown="panel.beginDrag" @keydown="panel.adjustByKeyboard" />
        <DesktopToolTabBar v-if="embedded" :tabs="tabs || []" :active="activeTool" :available="availableTools || []" :locale="locale" @select="emit('select-tab', $event)" @close="emit('close-tab', $event)" @open="emit('open-tab', $event)" @close-panel="emit('close')" />
        <header class="flex h-11 shrink-0 items-center gap-1 border-b border-slate-200 bg-white px-3">
          <img :src="resolveArtifactIcon(document.type)" alt="" class="h-5 w-5 shrink-0 object-contain" />
          <span class="min-w-0 flex-1 truncate text-sm font-medium text-slate-800" :title="document.title || document.filename || state?.filename">{{ document.title || document.filename || state?.filename }}</span>
          <div ref="pdfToolbarTarget" class="shrink-0" />
          <div v-if="(state?.kind === 'svg' || state?.kind === 'html' || state?.kind === 'markdown') && state.status === 'ready'" class="html-modes flex shrink-0 rounded-lg p-0.5 text-xs">
            <button type="button" :aria-pressed="!source" @click="source = false">{{ t('chat.filePreview.preview') }}</button>
            <button type="button" :aria-pressed="source" @click="source = true">{{ t('chat.filePreview.source') }}</button>
          </div>
          <FilePreviewControls :fullscreen="fullscreen" :zoom="zoom" :zoomable="state?.status === 'ready' && !usesPdfViewer" @fullscreen="fullscreen = !fullscreen" @zoom="setZoom" />
          <button v-if="!document.workspacePreview" type="button" class="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100" :aria-label="t('ui.download')" :title="t('ui.download')" @click="emit('download')">
            <svg viewBox="0 0 24 24" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12m-4-4 4 4 4-4M5 17v3h14v-3"/></svg>
          </button>
          <button type="button" class="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100" :aria-label="t('ui.close')" :title="t('ui.close')" @click="emit('close')">
            <svg viewBox="0 0 24 24" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M5 5l14 14M19 5 5 19"/></svg>
          </button>
        </header>
        <div class="min-h-0 flex-1 overflow-auto bg-slate-50">
          <div class="h-full" :style="{ zoom: usesPdfViewer || (state?.kind === 'svg' && !source) ? 1 : zoom }">
          <PdfDocumentViewer
            v-if="state?.status === 'ready' && state.url && (state.kind === 'pdf' || state.kind === 'office')"
            class="h-full"
            :url="state.url"
            :title="state.filename"
            :http-headers="state.url.startsWith('blob:') ? {} : authenticatedHeaders()"
            :toolbar-target="pdfToolbarTarget"
          />
          <pre v-else-if="state?.status === 'ready' && state.kind === 'text'" class="whitespace-pre-wrap break-words p-5 text-sm text-slate-800">{{ text }}</pre>
          <img v-else-if="state?.status === 'ready' && state.kind === 'image'" :src="text" :alt="state.filename" class="mx-auto max-w-full" />
          <video v-else-if="state?.kind === 'video' && state.status === 'ready'" :src="state.url" class="h-full w-full bg-black object-contain" controls playsinline preload="metadata" />
          <SvgFilePreview v-else-if="state?.status === 'ready' && state.kind === 'svg' && !source" :text="text" :filename="state.filename" :zoom="zoom" />
          <pre v-else-if="state?.status === 'ready' && state.kind === 'svg'" class="whitespace-pre-wrap break-words bg-white p-5 text-sm text-slate-800">{{ text }}</pre>
          <MarkdownFilePreview v-else-if="state?.status === 'ready' && state.kind === 'markdown' && !source" :text="text" />
          <CodeFilePreview v-else-if="state?.status === 'ready' && state.kind === 'markdown'" :content="text" :filename="state.filename" />
          <CodeFilePreview v-else-if="state?.status === 'ready' && state.kind === 'code'" :content="text" :filename="state.filename" />
          <HtmlFilePreview v-else-if="state?.status === 'ready' && state.kind === 'html'" :state="state" :text="text" :source="source" />
          <div v-else class="flex h-full flex-col items-center justify-center gap-3 p-8 text-center text-sm text-slate-600" role="status" aria-live="polite">
            <template v-if="state?.status === 'queued' || busy">
              <svg class="h-7 w-7 animate-spin text-blue-600" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle class="opacity-20" cx="12" cy="12" r="9" stroke="currentColor" stroke-width="3"/><path d="M12 3a9 9 0 0 1 9 9" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>
              <span>{{ t('chat.filePreview.loading') }}</span>
            </template>
            <span v-else-if="state?.status === 'unsupported'">{{ t('chat.filePreview.unsupported') }}</span>
            <span v-else>{{ t(error === 'unavailable' ? 'chat.filePreview.unavailable' : 'chat.filePreview.failed') }}</span>
            <button v-if="state?.status === 'failed' || error" type="button" class="rounded-lg bg-blue-600 px-4 py-2 text-white" @click="emit('retry')">{{ t('chat.filePreview.retry') }}</button>
          </div>
          </div>
        </div>
    </aside>
  </Teleport>
</template>

<style scoped>
.html-modes { background: #eef2f7; color: #475569; }
.html-modes button { padding: 5px 8px; border-radius: 6px; }
.html-modes button:hover { color: #2563eb; }
.html-modes button[aria-pressed=true] { background: white; color: #1d4ed8; box-shadow: 0 1px 3px #0002; }
:global(html.theme-dark .html-modes) { background: #101929; color: #becde1; }
:global(html.theme-dark .html-modes button:hover) { color: #bfdbfe; }
:global(html.theme-dark .html-modes button[aria-pressed=true]) { background: #26446b; color: #eff6ff; }
.chat-file-pane-fullscreen {
  position: fixed;
  inset: 0;
  z-index: 150;
  width: 100vw !important;
  height: 100dvh;
  border: 0;
}
@container (max-width: 900px) {
  .chat-file-pane:not(.chat-file-pane-fullscreen) {
    position:absolute;
    inset:0;
    z-index:30;
    width:100% !important;
  }
  .chat-file-resize { display:none }
}
</style>
