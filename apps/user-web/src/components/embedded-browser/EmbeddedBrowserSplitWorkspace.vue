<script setup lang="ts">
import { workspaceLauncher } from '../../composables/desktop/useWorkspaceLauncher'
import { computed, inject, ref, toRef } from 'vue'
import { capabilities } from '../../platform'
import DesktopToolTabBar from '../desktop/DesktopToolTabBar.vue'
import type { DesktopToolLauncherKind, DesktopToolTab, DesktopToolTabKind } from '../desktop/desktopToolTabs'
import { useDesktopToolPanelSize } from '../../composables/desktop/useDesktopToolPanelSize'
import { useBrowserReveal } from '../../composables/desktop-native/useBrowserReveal'
import { useEmbeddedBrowserPane } from '../../composables/desktop-native/useEmbeddedBrowserPane'
import { t } from '../../composables/i18n'
import EmbeddedBrowserMiniPill from './EmbeddedBrowserMiniPill.vue'
import EmbeddedBrowserNavBar from './EmbeddedBrowserNavBar.vue'
import EmbeddedBrowserPageTabs from './EmbeddedBrowserPageTabs.vue'
import EmbeddedBrowserViewport from './EmbeddedBrowserViewport.vue'

const props = defineProps<{
  active: boolean
  open: boolean
  sessionId?: string
  enabled?: boolean
  tabs?: DesktopToolTab[]
  activeTool?: string | null
  activeKind?: DesktopToolTabKind | null
  availableTools?: DesktopToolLauncherKind[]
  locale?: 'zh' | 'en'
}>()

const emit = defineEmits<{
  (event: 'update:open', value: boolean): void
  (event: 'select-tab', id: string): void
  (event: 'close-tab', id: string): void
  (event: 'open-tab', kind: DesktopToolLauncherKind): void
}>()

const panel = useDesktopToolPanelSize()
const sessionIdRef = toRef(props, 'sessionId')
const browser = useEmbeddedBrowserPane(sessionIdRef)
const dismissedSession = ref('')

const launcher = inject(workspaceLauncher)
const browserEnabled = computed(() => capabilities.embeddedBrowser && props.enabled !== false)
const panelOpen = computed(() => Boolean(
  browserEnabled.value
  && props.active
  && (!props.activeKind || props.activeKind === 'browser')
  && (
    (props.open && props.activeKind === 'browser')
    || (!props.activeKind && browser.state.value.open)
  ),
))

async function closePage(id: string): Promise<void> {
  const session = props.sessionId
  const state = await browser.closeTab(id)
  if (props.active && session === props.sessionId && !state.tabs.length && !state.open) {
    emit('close-tab', 'browser')
  }
}

function handleCloseTab(id: string): void {
  const target = (props.tabs || []).find(tab => tab.id === id)
  if (target?.kind === 'browser') void browser.closePane()
  emit('close-tab', id)
}

useBrowserReveal(
  () => ({ sessionId: browser.state.value.sessionId, requestId: browser.state.value.revealRequestId,
    open: browser.state.value.open, active: props.active, enabled: browserEnabled.value }),
  () => {
    dismissedSession.value = ''
    emit('open-tab', 'browser')
    emit('update:open', true)
  },
)

const showMiniPill = computed(() => Boolean(
  browserEnabled.value
  && props.active
  && !panelOpen.value
  && props.sessionId
  && dismissedSession.value !== props.sessionId
  && browser.state.value.url
  && browser.state.value.url !== 'about:blank',
))

function collapsePane(): void {
  void browser.closePane()
  emit('update:open', false)
}

function expandFromPill(): void {
  void browser.openPane()
  emit('open-tab', 'browser')
  emit('update:open', true)
}
</script>

<template>
  <div class="eb-split-workspace" :class="{ dragging: panel.dragging.value }">
    <div class="eb-chat-column"><slot /></div>

    <EmbeddedBrowserMiniPill
      v-if="showMiniPill"
      :title="browser.state.value.title"
      :url="browser.state.value.url"
      :loading="browser.state.value.loading"
      @expand="expandFromPill"
      @dismiss="dismissedSession = sessionId || ''"
    />

    <template v-if="panelOpen">
      <div
        class="eb-split-handle"
        role="separator"
        :aria-label="t('embeddedBrowser.resizeSplit')"
        aria-orientation="vertical"
        tabindex="0"
        @pointerdown="panel.beginDrag"
        @keydown="panel.adjustByKeyboard"
      ><span /></div>

      <aside class="eb-browser-pane" :style="{ width: panel.width.value }">
        <DesktopToolTabBar
          :tabs="tabs || []"
          :active="activeTool"
          :available="availableTools || []"
          :locale="locale"
          @select="emit('select-tab', $event)"
          @close="handleCloseTab"
          @open="emit('open-tab', $event)"
          @close-panel="collapsePane"
        >
          <template #browser-tabs>
            <EmbeddedBrowserPageTabs
              :tabs="browser.state.value.tabs"
              @select="browser.selectTab($event)"
              @close="closePage"
            />
          </template>
        </DesktopToolTabBar>
        <EmbeddedBrowserNavBar
          :url="browser.state.value.url"
          :loading="browser.state.value.loading"
          :can-go-back="browser.state.value.canGoBack"
          :can-go-forward="browser.state.value.canGoForward"
          @navigate="browser.navigate($event)"
          @back="browser.goBack()"
          @forward="browser.goForward()"
          @reload="browser.reload()"
        />
        <EmbeddedBrowserViewport
          :visible="panelOpen && !panel.dragging.value && !launcher?.trigger.value"
          :session-key="browser.state.value.sessionId"
          @bounds-change="browser.setBounds($event)"
        />
      </aside>
    </template>
  </div>
</template>

<style scoped>
.eb-split-workspace {
  position: relative;
  display: flex;
  width: 100%;
  height: 100%;
  min-width: 0;
  overflow: hidden;
  background: #ffffff;
}
:global(html.theme-dark:not(.platform-windows) .eb-split-workspace) {
  background: #111827;
}
:global(html.theme-dark:not(.platform-windows) .eb-browser-pane) {
  background: #111827;
  border-color: #334155;
}
:global(html.theme-dark:not(.platform-windows) .eb-split-handle) {
  background: #172438;
}
:global(html.theme-dark:not(.platform-windows) .eb-split-handle span) {
  background: #5b7394;
}
.eb-split-workspace.dragging {
  user-select: none;
  cursor: col-resize;
}
.eb-chat-column {
  flex: 1 1 auto;
  height: 100%;
  min-width: 0;
}
.eb-browser-pane {
  display: flex;
  flex-direction: column;
  flex: none;
  max-width: 82vw;
  height: 100%;
  min-width: 0;
  border-left: 1px solid #cbd5e1;
  background: #ffffff;
}
.eb-split-handle {
  position: relative;
  z-index: 20;
  width: 7px;
  flex: 0 0 7px;
  cursor: col-resize;
  background: #f8fafc;
  outline: none;
}
.eb-split-handle span {
  position: absolute;
  top: 50%;
  left: 2px;
  width: 3px;
  height: 36px;
  transform: translateY(-50%);
  border-radius: 2px;
  background: #cbd5e1;
}
.eb-split-handle:hover span,
.eb-split-handle:focus-visible span {
  background: #2563eb;
}
@media (max-width: 900px) {
  .eb-split-workspace { display: block; }
  .eb-chat-column { width: 100% !important; }
  .eb-split-handle { display: none; }
  .eb-browser-pane { position: absolute; inset: 0; z-index: 30; width: 100% !important; }
}
</style>
