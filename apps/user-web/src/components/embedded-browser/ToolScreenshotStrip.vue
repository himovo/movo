<script setup lang="ts">
import { computed, ref } from 'vue'
import { t } from '../../composables/i18n'

interface InlineToolImage {
  media_type?: string
  data_url?: string
  name?: string
}

const props = defineProps<{
  images?: unknown
}>()

const activePreviewUrl = ref('')

const renderableImages = computed<Array<{ url: string; alt: string }>>(() => {
  if (!Array.isArray(props.images)) return []
  return (props.images as InlineToolImage[])
    .filter((img) => typeof img?.data_url === 'string' && img.data_url.startsWith('data:image/'))
    .map((img) => ({
      url: String(img.data_url),
      alt: String(img.name || t('execution.v3.screenshot_preview')),
    }))
})
</script>

<template>
  <div v-if="renderableImages.length" class="tool-screenshot-strip">
    <button
      v-for="(image, idx) in renderableImages"
      :key="idx"
      type="button"
      class="tool-screenshot-thumb"
      @click="activePreviewUrl = image.url"
    >
      <img :src="image.url" :alt="image.alt" loading="lazy" />
    </button>

    <Teleport to="body">
      <div
        v-if="activePreviewUrl"
        class="tool-screenshot-lightbox"
        role="dialog"
        aria-modal="true"
        @click="activePreviewUrl = ''"
      >
        <button
          type="button"
          class="tool-screenshot-close"
          :aria-label="t('execution.v3.screenshot_close')"
          @click.stop="activePreviewUrl = ''"
        >
          &times;
        </button>
        <img :src="activePreviewUrl" :alt="t('execution.v3.screenshot_preview')" @click.stop />
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.tool-screenshot-strip {
  display: flex;
  flex-basis: 100%;
  flex-wrap: wrap;
  gap: 8px;
  padding: 4px 0 4px 28px;
}
.tool-screenshot-thumb {
  padding: 0;
  border: 1px solid #cbd5e1;
  border-radius: 8px;
  background: #f8fafc;
  overflow: hidden;
  cursor: zoom-in;
}
.tool-screenshot-thumb img {
  display: block;
  max-width: 168px;
  max-height: 108px;
  object-fit: cover;
}
.tool-screenshot-lightbox {
  position: fixed;
  inset: 0;
  z-index: 9999;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 32px;
  background: rgba(15, 23, 42, 0.82);
}
.tool-screenshot-lightbox img {
  max-width: 92vw;
  max-height: 88vh;
  border-radius: 10px;
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.45);
}
.tool-screenshot-close {
  position: absolute;
  top: 18px;
  right: 22px;
  width: 36px;
  height: 36px;
  border: 0;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.16);
  color: #ffffff;
  font-size: 22px;
  cursor: pointer;
}
</style>
