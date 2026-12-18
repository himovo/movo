<script setup lang="ts">
import { ref, watch } from 'vue'
import { t } from '../../composables/i18n'

const props = defineProps<{
  url: string
  loading: boolean
  canGoBack: boolean
  canGoForward: boolean
}>()

const emit = defineEmits<{
  (event: 'navigate', url: string): void
  (event: 'back'): void
  (event: 'forward'): void
  (event: 'reload'): void
}>()

const draftUrl = ref(props.url === 'about:blank' ? '' : props.url)
const focused = ref(false)

watch(
  () => props.url,
  (next) => {
    if (!focused.value) {
      draftUrl.value = next === 'about:blank' ? '' : next
    }
  },
)

function submitAddress(): void {
  const value = draftUrl.value.trim()
  if (!value) return
  emit('navigate', value)
}
</script>

<template>
  <div class="eb-navbar">
    <button
      type="button"
      class="eb-nav-btn"
      :disabled="!canGoBack"
      :title="t('embeddedBrowser.back')"
      :aria-label="t('embeddedBrowser.back')"
      @click="emit('back')"
    >
      &larr;
    </button>
    <button
      type="button"
      class="eb-nav-btn"
      :disabled="!canGoForward"
      :title="t('embeddedBrowser.forward')"
      :aria-label="t('embeddedBrowser.forward')"
      @click="emit('forward')"
    >
      &rarr;
    </button>
    <button
      type="button"
      class="eb-nav-btn"
      :title="t('embeddedBrowser.reload')"
      :aria-label="t('embeddedBrowser.reload')"
      @click="emit('reload')"
    >
      &#x21bb;
    </button>
    <form class="eb-url-form" @submit.prevent="submitAddress">
      <input
        v-model="draftUrl"
        type="text"
        class="eb-url-input"
        spellcheck="false"
        autocomplete="off"
        :placeholder="t('embeddedBrowser.urlPlaceholder')"
        :aria-label="t('embeddedBrowser.urlAriaLabel')"
        @focus="focused = true"
        @blur="focused = false"
      />
    </form>
  </div>
</template>

<style scoped>
.eb-navbar {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 40px;
  padding: 0 10px;
  background: #ffffff;
  border-bottom: 1px solid #e2e8f0;
}
.eb-nav-btn {
  flex: none;
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #334155;
  font-size: 14px;
  cursor: pointer;
}
.eb-nav-btn:hover:not(:disabled) {
  background: #f1f5f9;
  color: #0f172a;
}
.eb-nav-btn:disabled {
  opacity: 0.35;
  cursor: default;
}
.eb-url-form {
  flex: 1 1 auto;
  min-width: 0;
}
.eb-url-input {
  width: 100%;
  height: 28px;
  padding: 0 10px;
  border: 1px solid #e2e8f0;
  border-radius: 7px;
  background: #f8fafc;
  color: #0f172a;
  font-size: 12px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  outline: none;
}
.eb-url-input:focus {
  border-color: #3b82f6;
  background: #ffffff;
}
</style>
