<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { NativeBrowserBounds } from '../../platform'
import { t } from '../../composables/i18n'

const props = defineProps<{
  visible: boolean
  sessionKey: string
}>()

const emit = defineEmits<{
  (event: 'bounds-change', bounds: NativeBrowserBounds): void
}>()

const container = ref<HTMLElement | null>(null)
let resizeObserver: ResizeObserver | null = null
let rafId: number | null = null

const ZERO_BOUNDS: NativeBrowserBounds = { x: 0, y: 0, width: 0, height: 0 }

function reportBounds(): void {
  if (!props.visible || !container.value) {
    emit('bounds-change', ZERO_BOUNDS)
    return
  }
  const rect = container.value.getBoundingClientRect()
  emit('bounds-change', {
    x: Math.max(0, Math.round(rect.left)),
    y: Math.max(0, Math.round(rect.top)),
    width: Math.max(0, Math.round(rect.width)),
    height: Math.max(0, Math.round(rect.height)),
  })
}

function scheduleBoundsReport(): void {
  if (rafId !== null) cancelAnimationFrame(rafId)
  rafId = requestAnimationFrame(() => {
    rafId = null
    reportBounds()
  })
}

watch(
  () => [props.visible, props.sessionKey],
  () => {
    scheduleBoundsReport()
  },
)

onMounted(() => {
  if (typeof ResizeObserver !== 'undefined' && container.value) {
    resizeObserver = new ResizeObserver(() => scheduleBoundsReport())
    resizeObserver.observe(container.value)
  }
  window.addEventListener('resize', scheduleBoundsReport)
  scheduleBoundsReport()
})

onBeforeUnmount(() => {
  if (rafId !== null) cancelAnimationFrame(rafId)
  resizeObserver?.disconnect()
  window.removeEventListener('resize', scheduleBoundsReport)
  emit('bounds-change', ZERO_BOUNDS)
})
</script>

<template>
  <div ref="container" class="eb-viewport">
    <div class="eb-viewport-placeholder">
      <span>{{ t('embeddedBrowser.sharedLiveHint') }}</span>
    </div>
  </div>
</template>

<style scoped>
.eb-viewport {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  width: 100%;
  background: #f8fafc;
}
.eb-viewport-placeholder {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  padding: 24px;
  color: #94a3b8;
  font-size: 12px;
  text-align: center;
  pointer-events: none;
}
</style>
