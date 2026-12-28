<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { t } from '../../composables/i18n'
import { editMessageImage } from '../../api/imageEdits'
import { fetchImageModels, type ChatModelOption } from '../../api/models'
import type { ImageEditingContext } from './imageEditingContext'
import type { DocumentInfo } from './types'
import CutOutline from '@vicons/ionicons5/es/CutOutline'
import LayersOutline from '@vicons/ionicons5/es/LayersOutline'
import SparklesOutline from '@vicons/ionicons5/es/SparklesOutline'
import ColorPaletteOutline from '@vicons/ionicons5/es/ColorPaletteOutline'
import ArrowUpOutline from '@vicons/ionicons5/es/ArrowUpOutline'

const props = defineProps<{ src: string; context: ImageEditingContext; objectPath?: string }>()
const emit = defineEmits<{
  (event: 'edited', document: DocumentInfo): void
  (event: 'busy-change', busy: boolean): void
}>()

const prompt = ref('')
const input = ref<HTMLTextAreaElement>()
const busy = ref(false)
const error = ref('')
const needsModel = ref(false)
const selectedModel = ref('')
const models = ref<ChatModelOption[]>([])
const modelsLoading = ref(false)
const shortcutLabel =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘↵' : 'Ctrl+↵'

const presets = ['removeBackground', 'replaceBackground', 'enhance', 'restyle'] as const
const presetIcons = {
  removeBackground: CutOutline,
  replaceBackground: LayersOutline,
  enhance: SparklesOutline,
  restyle: ColorPaletteOutline,
}

const selectedModelLabel = computed(() => {
  if (!selectedModel.value) return ''
  const found = models.value.find((m) => m.id === selectedModel.value)
  return found ? found.displayName || found.modelName : ''
})

function syncTextareaHeight() {
  const el = input.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${Math.min(124, Math.max(42, el.scrollHeight))}px`
}

function isPresetSelected(preset: (typeof presets)[number]): boolean {
  const template = t(`imageEdit.${preset}Prompt`)
  return Boolean(template && prompt.value.startsWith(template))
}

function applyPreset(preset: (typeof presets)[number]) {
  error.value = ''
  prompt.value = t(`imageEdit.${preset}Prompt`)
  nextTick(() => {
    const el = input.value
    if (!el) return
    syncTextareaHeight()
    el.focus()
    const len = el.value.length
    el.setSelectionRange(len, len)
  })
}

function clearPrompt() {
  prompt.value = ''
  error.value = ''
  nextTick(() => {
    syncTextareaHeight()
    input.value?.focus()
  })
}

watch(
  () => props.src,
  () => {
    needsModel.value = false
    selectedModel.value = ''
    error.value = ''
    nextTick(syncTextareaHeight)
  },
)

watch(busy, (val) => emit('busy-change', val))

async function chooseLegacyModel() {
  needsModel.value = true
  modelsLoading.value = true
  try {
    models.value = await fetchImageModels()
    if (models.value.length === 1 && !selectedModel.value) {
      selectedModel.value = models.value[0]!.id
    }
  } catch {
    error.value = t('imageEdit.modelsUnavailable')
  } finally {
    modelsLoading.value = false
  }
}

async function submit() {
  if (busy.value || !prompt.value.trim() || (needsModel.value && !selectedModel.value)) return
  busy.value = true
  error.value = ''
  const context = props.context
  try {
    const result = await editMessageImage(context.sessionId, context.messageId, {
      prompt: prompt.value.trim(),
      source_url: props.src,
      object_path: props.objectPath,
      image_model_id: selectedModel.value || undefined,
    })
    context.onEdited(result)
    emit('edited', result)
    prompt.value = ''
    nextTick(syncTextareaHeight)
  } catch (failure) {
    const detail = (failure as { response?: { data?: { detail?: string } } }).response?.data?.detail
    if (detail === 'image_edit_model_required') {
      error.value = t('imageEdit.modelRequired')
      await chooseLegacyModel()
      return
    }
    error.value = t(
      detail === 'image_source_unavailable'
        ? 'imageEdit.sourceUnavailable'
        : detail === 'image_message_running'
          ? 'imageEdit.busy'
          : detail === 'image_edit_model_unavailable' || detail === 'image_edit_model_mismatch'
            ? 'imageEdit.modelUnavailable'
            : 'imageEdit.failed',
    )
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <form class="image-edit-panel" :aria-busy="busy" @submit.prevent="submit">
    <label v-if="needsModel" class="image-edit-model">
      <span>{{ t('imageEdit.selectModel') }}</span>
      <select v-model="selectedModel" :disabled="busy || modelsLoading" :aria-label="t('imageEdit.selectModel')">
        <option disabled value="">
          {{ t(modelsLoading ? 'imageEdit.modelsLoading' : 'imageEdit.selectModel') }}
        </option>
        <option v-for="model in models" :key="model.id" :value="model.id">
          {{ model.displayName || model.modelName }} · {{ model.providerName }}
        </option>
      </select>
    </label>

    <div class="image-edit-top-row">
      <div class="image-edit-presets">
        <button
          v-for="preset in presets"
          :key="preset"
          type="button"
          :disabled="busy"
          :class="{ 'is-selected': isPresetSelected(preset) }"
          @click="applyPreset(preset)"
        >
          <component :is="presetIcons[preset]" aria-hidden="true" />
          <span>{{ t(`imageEdit.${preset}`) }}</span>
        </button>
      </div>

      <button v-if="prompt.trim() && !busy" type="button" class="image-edit-clear" @click="clearPrompt">
        {{ t('imageEdit.clear') }}
      </button>
    </div>

    <div class="image-edit-input">
      <textarea
        ref="input"
        v-model="prompt"
        :disabled="busy"
        :aria-label="t('imageEdit.placeholder')"
        :placeholder="t('imageEdit.placeholder')"
        rows="1"
        maxlength="4000"
        @input="syncTextareaHeight"
        @keydown.ctrl.enter.prevent="submit"
        @keydown.meta.enter.prevent="submit"
      />
      <button
        type="submit"
        class="image-edit-submit"
        :aria-label="t(busy ? 'imageEdit.working' : 'imageEdit.submit')"
        :disabled="busy || !prompt.trim() || (needsModel && !selectedModel)"
      >
        <span v-if="busy" class="image-edit-spinner" aria-hidden="true" />
        <ArrowUpOutline v-else aria-hidden="true" />
        <span>{{ t(busy ? 'imageEdit.working' : 'imageEdit.submit') }}</span>
      </button>
    </div>

    <div class="image-edit-footer">
      <div class="footer-left">
        <span v-if="selectedModelLabel" class="model-chip">{{ selectedModelLabel }}</span>
        <span class="footer-status" :class="{ 'is-highlight': busy }">
          {{ t(busy ? 'imageEdit.working' : 'imageEdit.footerHint') }}
        </span>
      </div>
      <div class="footer-right">
        <span class="kbd-hint" aria-hidden="true">{{ shortcutLabel }}</span>
      </div>
    </div>

    <p v-if="error" class="image-edit-error" role="alert">{{ error }}</p>
  </form>
</template>

<style scoped src="./media-edit.css"></style>
