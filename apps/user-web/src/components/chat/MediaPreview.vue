<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { saveBlobDownload } from '../../utils/desktopResources'
import { t } from '../../composables/i18n'
import VideocamOutline from '@vicons/ionicons5/es/VideocamOutline'
import AddOutline from '@vicons/ionicons5/es/AddOutline'
import RemoveOutline from '@vicons/ionicons5/es/RemoveOutline'
import DownloadOutline from '@vicons/ionicons5/es/DownloadOutline'
import CloseOutline from '@vicons/ionicons5/es/CloseOutline'
import ImageOutline from '@vicons/ionicons5/es/ImageOutline'

const props = defineProps<{
  src: string
  alt: string
  title: string
  video?: boolean
  busy?: boolean
  busyText?: string
  metaBadge?: string
}>()
const emit = defineEmits<{ close: []; mediaError: [] }>()

const closeButton = ref<HTMLButtonElement | null>(null)
const downloading = ref(false)
const downloadError = ref(false)
const viewport = ref<HTMLDivElement | null>(null)
const viewportSize = ref({ width: 0, height: 0 })
const naturalSize = ref({ width: 0, height: 0 })
const zoom = ref(1)

const isPanning = ref(false)
const panStart = ref({ x: 0, y: 0, scrollLeft: 0, scrollTop: 0 })

watch(
  () => props.src,
  () => {
    zoom.value = 1
    downloadError.value = false
  },
)

const dimensionText = computed(() => {
  const { width, height } = naturalSize.value
  if (!width || !height) return ''
  return `${width} × ${height}`
})

const baseWidth = computed(() => {
  const { width, height } = naturalSize.value
  const vw = Math.max(0, viewportSize.value.width - 24)
  const vh = Math.max(0, viewportSize.value.height - 16)
  if (!width || !height || !vw || !vh) return 0
  return Math.min(width, 1400, vw, (width * vh) / height)
})

const displayWidth = computed(() => Math.round(baseWidth.value * zoom.value))
const isOverflowing = computed(
  () =>
    naturalSize.value.width > 0 &&
    (displayWidth.value > viewportSize.value.width - 12 ||
      (displayWidth.value * naturalSize.value.height) / naturalSize.value.width > viewportSize.value.height - 8),
)

function measureViewport() {
  viewportSize.value = {
    width: viewport.value?.clientWidth || 0,
    height: viewport.value?.clientHeight || 0,
  }
}

function onImageLoad(event: Event) {
  const image = event.target as HTMLImageElement
  naturalSize.value = { width: image.naturalWidth, height: image.naturalHeight }
  measureViewport()
}

function videoLoaded(event: Event) {
  const video = event.target as HTMLVideoElement
  naturalSize.value = { width: video.videoWidth, height: video.videoHeight }
  measureViewport()
}

function changeZoom(next: number) {
  zoom.value = Math.max(0.5, Math.min(3, Math.round(next * 100) / 100))
}

function toggleDoubleZoom() {
  if (props.video) return
  changeZoom(zoom.value > 1.05 ? 1 : 2)
}

function onViewportWheel(event: WheelEvent) {
  if (props.video) return
  if (event.ctrlKey || event.metaKey) {
    event.preventDefault()
    const step = event.deltaY < 0 ? 0.15 : -0.15
    changeZoom(zoom.value + step)
  }
}

function onPanPointerDown(event: PointerEvent) {
  if (props.video || !isOverflowing.value || event.button !== 0 || !viewport.value) return
  isPanning.value = true
  panStart.value = {
    x: event.clientX,
    y: event.clientY,
    scrollLeft: viewport.value.scrollLeft,
    scrollTop: viewport.value.scrollTop,
  }
  ;(event.currentTarget as HTMLElement)?.setPointerCapture?.(event.pointerId)
}

function onPanPointerMove(event: PointerEvent) {
  if (!isPanning.value || !viewport.value) return
  viewport.value.scrollLeft = panStart.value.scrollLeft - (event.clientX - panStart.value.x)
  viewport.value.scrollTop = panStart.value.scrollTop - (event.clientY - panStart.value.y)
}

function onPanPointerUp() {
  isPanning.value = false
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && !event.isComposing && !document.fullscreenElement) emit('close')
}

function mediaFilename(): string {
  if (props.video) return 'movo-video.mp4'
  if (props.src.startsWith('data:image/svg+xml')) return 'diagram.svg'
  try {
    const name = decodeURIComponent(new URL(props.src, window.location.href).pathname.split('/').pop() || '')
    return name && /\.(?:png|jpe?g|webp|gif|svg|avif)$/i.test(name) ? name : 'movo-image.png'
  } catch {
    return 'movo-image.png'
  }
}

async function downloadMedia() {
  if (downloading.value) return
  downloading.value = true
  downloadError.value = false
  try {
    const response = await fetch(props.src)
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    await saveBlobDownload(await response.blob(), mediaFilename())
  } catch {
    downloadError.value = true
  } finally {
    downloading.value = false
  }
}

let observer: ResizeObserver | undefined
onMounted(() => {
  if (viewport.value && typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(measureViewport)
    observer.observe(viewport.value)
  }
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('resize', measureViewport)
  nextTick(() => {
    closeButton.value?.focus()
    measureViewport()
  })
})
onBeforeUnmount(() => {
  observer?.disconnect()
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('resize', measureViewport)
})
</script>

<template>
  <Teleport to="body">
    <div
      class="image-preview-backdrop"
      role="dialog"
      aria-modal="true"
      :aria-label="alt || title"
      @click.self="emit('close')"
    >
      <header class="image-preview-toolbar">
        <div class="image-preview-heading">
          <span class="heading-icon-badge">
            <component :is="video ? VideocamOutline : ImageOutline" aria-hidden="true" />
          </span>
          <span class="heading-title">{{ title }}</span>
          <span v-if="dimensionText" class="heading-meta-pill">{{ dimensionText }}</span>
          <span v-if="metaBadge" class="heading-meta-pill is-subtle">{{ metaBadge }}</span>
          <slot name="header-extra" />
        </div>

        <div class="image-preview-controls">
          <div class="image-preview-zoom">
            <button
              type="button"
              :aria-label="t(video ? 'chat.video_preview.zoom_out' : 'chat.image_preview.zoom_out')"
              :disabled="zoom <= 0.5"
              @click="changeZoom(zoom - 0.25)"
            >
              <RemoveOutline aria-hidden="true" />
            </button>
            <button
              type="button"
              class="image-preview-percent"
              :aria-label="t(video ? 'chat.video_preview.reset_zoom' : 'chat.image_preview.reset_zoom')"
              @click="changeZoom(1)"
            >
              {{ Math.round(zoom * 100) }}%
            </button>
            <button
              type="button"
              :aria-label="t(video ? 'chat.video_preview.zoom_in' : 'chat.image_preview.zoom_in')"
              :disabled="zoom >= 3"
              @click="changeZoom(zoom + 0.25)"
            >
              <AddOutline aria-hidden="true" />
            </button>
          </div>

          <button
            type="button"
            class="image-preview-download"
            :aria-label="t(video ? 'chat.video_preview.download' : 'chat.image_preview.download')"
            :title="t(video ? 'chat.video_preview.download' : 'chat.image_preview.download')"
            :disabled="downloading"
            @click="downloadMedia"
          >
            <DownloadOutline aria-hidden="true" />
            <span>{{ t(downloading ? 'chat.image_preview.downloading' : 'ui.download') }}</span>
          </button>

          <span class="image-preview-separator" aria-hidden="true" />

          <button
            ref="closeButton"
            type="button"
            class="image-preview-close"
            :aria-label="t(video ? 'chat.video_preview.close' : 'chat.image_preview.close')"
            :title="`${t(video ? 'chat.video_preview.close' : 'chat.image_preview.close')} (Esc)`"
            @click="emit('close')"
          >
            <CloseOutline aria-hidden="true" />
          </button>
        </div>
      </header>

      <div
        ref="viewport"
        class="image-preview-viewport"
        :class="{
          'is-overflowing': isOverflowing,
          'is-panning': isPanning,
          'can-pan': !video && isOverflowing,
        }"
        @click.self="emit('close')"
        @wheel="onViewportWheel"
        @pointerdown="onPanPointerDown"
        @pointermove="onPanPointerMove"
        @pointerup="onPanPointerUp"
        @pointercancel="onPanPointerUp"
      >
        <div
          class="media-stage-frame"
          :class="{ 'is-video': video, 'is-image': !video, 'is-busy': busy }"
          :style="displayWidth ? { width: `${displayWidth}px` } : undefined"
        >
          <video
            v-if="video"
            :key="src"
            :src="src"
            controls
            playsinline
            preload="metadata"
            class="image-preview-picture"
            @loadedmetadata="videoLoaded"
            @error="emit('mediaError')"
          />
          <img
            v-else
            :src="src"
            :alt="alt"
            draggable="false"
            class="image-preview-picture is-transparent-grid"
            @load="onImageLoad"
            @dblclick="toggleDoubleZoom"
          />

          <transition name="stage-fade">
            <div v-if="busy" class="media-busy-overlay" aria-live="polite">
              <div class="media-busy-pill">
                <span class="media-busy-ring" aria-hidden="true" />
                <span>{{ busyText || 'AI 正在处理画面…' }}</span>
              </div>
            </div>
          </transition>
        </div>
      </div>

      <slot />

      <p v-if="downloadError" class="image-preview-error" role="alert">
        {{ t('chat.image_preview.download_failed') }}
      </p>
    </div>
  </Teleport>
</template>

<style scoped>
.image-preview-backdrop {
  position: fixed;
  inset: 0;
  z-index: 10000;
  background:
    radial-gradient(62% 48% at 50% 42%, rgb(68 122 255 / 9%) 0%, rgb(15 20 32 / 0%) 72%),
    radial-gradient(45% 32% at 50% 96%, rgb(99 102 241 / 7%) 0%, transparent 75%),
    rgb(9 11 16 / 95%);
  backdrop-filter: blur(24px) saturate(140%);
  -webkit-backdrop-filter: blur(24px) saturate(140%);
  display: flex;
  flex-direction: column;
  gap: 18px;
  padding: 16px 28px 24px;
  box-sizing: border-box;
  -webkit-app-region: no-drag;
  color: #edf1f7;
}

.image-preview-toolbar {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  min-height: 42px;
}

.image-preview-heading {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  flex-wrap: wrap;
}

.heading-icon-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: 9px;
  background: linear-gradient(180deg, rgb(79 140 255 / 20%) 0%, rgb(59 111 235 / 10%) 100%);
  border: 1px solid rgb(122 170 255 / 24%);
  color: #8ab4ff;
  box-shadow: inset 0 1px 0 rgb(255 255 255 / 10%);
  flex: none;
}

.heading-icon-badge svg {
  width: 16px;
  height: 16px;
}

.heading-title {
  font-size: 14px;
  font-weight: 600;
  color: #f1f5fb;
  letter-spacing: 0.01em;
}

.heading-meta-pill {
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 0 8px;
  border-radius: 999px;
  background: rgb(255 255 255 / 6%);
  border: 1px solid rgb(255 255 255 / 9%);
  color: #9aa6b8;
  font-size: 11.5px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.01em;
}

.heading-meta-pill.is-subtle {
  background: rgb(79 140 255 / 10%);
  border-color: rgb(120 169 255 / 18%);
  color: #b4cdfa;
}

.image-preview-controls {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: none;
}

.image-preview-toolbar button {
  display: inline-flex;
  min-width: 36px;
  min-height: 36px;
  align-items: center;
  justify-content: center;
  border: 1px solid transparent;
  border-radius: 10px;
  background: transparent;
  color: #cbd3df;
  cursor: pointer;
  transition: color 150ms ease, background 150ms ease, border-color 150ms ease, transform 120ms ease;
}

.image-preview-toolbar button svg {
  width: 17px;
  height: 17px;
}

.image-preview-toolbar button:hover:not(:disabled) {
  background: rgb(255 255 255 / 9%);
  color: #ffffff;
}

.image-preview-toolbar button:active:not(:disabled) {
  transform: scale(0.97);
}

.image-preview-toolbar button:focus-visible {
  outline: 2px solid #7aa7ff;
  outline-offset: 2px;
}

.image-preview-toolbar button:disabled {
  opacity: 0.32;
  cursor: not-allowed;
}

.image-preview-zoom {
  display: inline-flex;
  align-items: center;
  border: 1px solid rgb(255 255 255 / 10%);
  border-radius: 11px;
  padding: 2px;
  background: rgb(255 255 255 / 4.5%);
  box-shadow: inset 0 1px 0 rgb(255 255 255 / 5%);
}

.image-preview-zoom button {
  min-height: 30px;
  min-width: 30px;
  border-radius: 8px;
}

.image-preview-zoom .image-preview-percent {
  min-width: 54px;
  padding: 0 4px;
  font-size: 12px;
  font-weight: 500;
  color: #e2e8f2;
  font-variant-numeric: tabular-nums;
}

.image-preview-toolbar .image-preview-download {
  gap: 6px;
  padding: 0 13px;
  min-height: 36px;
  border-radius: 11px;
  border-color: rgb(255 255 255 / 12%);
  background: rgb(255 255 255 / 5.5%);
  box-shadow: inset 0 1px 0 rgb(255 255 255 / 6%);
  font-size: 12.5px;
  font-weight: 500;
}

.image-preview-toolbar .image-preview-download:hover:not(:disabled) {
  border-color: rgb(255 255 255 / 22%);
  background: rgb(255 255 255 / 10%);
}

.image-preview-toolbar .image-preview-close {
  border-radius: 11px;
  border-color: rgb(255 255 255 / 8%);
  background: rgb(255 255 255 / 4%);
}

.image-preview-toolbar .image-preview-close:hover:not(:disabled) {
  border-color: rgb(255 255 255 / 18%);
  background: rgb(255 255 255 / 11%);
}

.image-preview-separator {
  width: 1px;
  height: 18px;
  background: rgb(255 255 255 / 11%);
}

.image-preview-viewport {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  flex: 1;
  min-height: 0;
  overflow: auto;
  scrollbar-width: thin;
  scrollbar-color: rgb(255 255 255 / 18%) transparent;
}

.image-preview-viewport.is-overflowing {
  display: grid;
  place-items: center;
}

.image-preview-viewport.can-pan {
  cursor: grab;
}

.image-preview-viewport.is-panning {
  cursor: grabbing;
  user-select: none;
}

.media-stage-frame {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  max-width: 100%;
  max-height: 100%;
  border-radius: 16px;
  overflow: hidden;
  background: #080a0f;
  box-shadow:
    0 28px 90px rgb(0 0 0 / 68%),
    0 6px 24px rgb(0 0 0 / 40%),
    0 0 0 1px rgb(255 255 255 / 10%);
  transition: box-shadow 220ms ease;
}

.is-overflowing .media-stage-frame {
  max-width: none;
  max-height: none;
  margin: auto;
}

.media-stage-frame.is-busy {
  box-shadow:
    0 28px 90px rgb(0 0 0 / 70%),
    0 0 0 1px rgb(104 156 255 / 42%),
    0 0 42px rgb(68 126 255 / 18%);
}

.image-preview-picture {
  display: block;
  width: 100%;
  height: auto;
  max-height: 100%;
  object-fit: contain;
  border-radius: 16px;
}

/* Subtle dark checkerboard reveals transparent PNG cut-outs cleanly without distracting solid images */
.image-preview-picture.is-transparent-grid {
  background-color: #11151d;
  background-image:
    linear-gradient(45deg, #171c26 25%, transparent 25%),
    linear-gradient(-45deg, #171c26 25%, transparent 25%),
    linear-gradient(45deg, transparent 75%, #171c26 75%),
    linear-gradient(-45deg, transparent 75%, #171c26 75%);
  background-size: 20px 20px;
  background-position: 0 0, 0 10px, 10px -10px, -10px 0;
}

.media-busy-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(180deg, rgb(8 11 18 / 36%) 0%, rgb(8 11 18 / 58%) 100%);
  backdrop-filter: blur(4px);
  pointer-events: none;
}

.media-busy-pill {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 9px 16px;
  border-radius: 999px;
  background: rgb(17 23 35 / 88%);
  border: 1px solid rgb(125 172 255 / 34%);
  box-shadow: 0 12px 32px rgb(0 0 0 / 50%);
  color: #eef4ff;
  font-size: 13px;
  font-weight: 500;
}

.media-busy-ring {
  width: 15px;
  height: 15px;
  border: 2px solid rgb(138 180 255 / 30%);
  border-top-color: #8ab4ff;
  border-radius: 50%;
  animation: stage-spin 0.8s linear infinite;
}

.stage-fade-enter-active,
.stage-fade-leave-active {
  transition: opacity 180ms ease;
}
.stage-fade-enter-from,
.stage-fade-leave-to {
  opacity: 0;
}

@keyframes stage-spin {
  to {
    transform: rotate(360deg);
  }
}

.image-preview-error {
  position: absolute;
  bottom: 22px;
  left: 50%;
  transform: translateX(-50%);
  border-radius: 10px;
  background: rgb(42 16 20 / 94%);
  border: 1px solid rgb(248 113 113 / 35%);
  color: #fecaca;
  padding: 8px 14px;
  font-size: 12.5px;
  box-shadow: 0 12px 30px rgb(0 0 0 / 45%);
}

/* Native caption controls are composited above web content. */
:global(html.platform-desktop .image-preview-backdrop) {
  top: max(48px, env(titlebar-area-height, 0px));
}

@media (max-width: 640px) {
  .image-preview-backdrop {
    padding: 12px 12px max(14px, env(safe-area-inset-bottom));
    gap: 12px;
  }
  .image-preview-toolbar {
    gap: 8px;
  }
  .image-preview-heading {
    gap: 6px;
  }
  .heading-title {
    font-size: 13px;
  }
  .heading-icon-badge,
  .heading-meta-pill,
  .image-preview-download span,
  .image-preview-separator {
    display: none;
  }
  .image-preview-controls {
    gap: 6px;
  }
  .image-preview-toolbar .image-preview-download {
    padding: 0;
    min-width: 36px;
  }
  .image-preview-percent {
    min-width: 46px !important;
  }
}

@media (prefers-reduced-motion: reduce) {
  .image-preview-toolbar button,
  .media-stage-frame {
    transition: none;
  }
  .media-busy-ring {
    animation: none;
  }
}
</style>
