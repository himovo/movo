<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import ArrowUpOutline from '@vicons/ionicons5/es/ArrowUpOutline'
import ArrowUndoOutline from '@vicons/ionicons5/es/ArrowUndoOutline'
import LayersOutline from '@vicons/ionicons5/es/LayersOutline'
import ColorPaletteOutline from '@vicons/ionicons5/es/ColorPaletteOutline'
import CameraOutline from '@vicons/ionicons5/es/CameraOutline'
import FilmOutline from '@vicons/ionicons5/es/FilmOutline'
import TimeOutline from '@vicons/ionicons5/es/TimeOutline'
import RefreshOutline from '@vicons/ionicons5/es/RefreshOutline'
import MediaPreview from '../MediaPreview.vue'
import { api, type Job, type Operation, type VideoModel, pending, useVideoLabels } from './videos'
import { editingModels, submitEdit } from './videoEdits'
import { t } from '../../../composables/i18n'

const props = defineProps<{ job: Job }>()
const emit = defineEmits<{ close: []; refresh: [] }>()
const label = useVideoLabels()
const current = ref(props.job)
const models = ref<VideoModel[]>([])
const modelId = ref('')
const model = computed(() => models.value.find((m) => m.id === modelId.value))
const modes = computed(() => model.value?.video.operations || [])
const mode = ref<Operation>('edit')
const prompt = ref('')
const input = ref<HTMLTextAreaElement>()
const busy = ref(false)
const note = ref('')
const error = ref('')
const playbackError = ref(false)
const presets = { scene: LayersOutline, style: ColorPaletteOutline, camera: CameraOutline }
const shortcutLabel =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘↵' : 'Ctrl+↵'

let requestId = ''
let timer: ReturnType<typeof setTimeout> | undefined
let disposed = false

const videoMetaBadge = computed(() => {
  const parts: string[] = []
  if (current.value.resolution) parts.push(current.value.resolution)
  if (current.value.seconds) parts.push(`${current.value.seconds}s`)
  return parts.join(' · ')
})

function syncTextareaHeight() {
  const el = input.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${Math.min(124, Math.max(42, el.scrollHeight))}px`
}

function isPresetActive(key: string): boolean {
  if (mode.value !== 'edit') return false
  const template = label(key + 'Prompt')
  return Boolean(template && prompt.value.startsWith(template))
}

watch(modelId, () => {
  mode.value = modes.value.includes('edit') ? 'edit' : modes.value[0] || 'edit'
})

watch([prompt, mode, modelId, current], () => {
  requestId = ''
  nextTick(syncTextareaHeight)
})

function choose(operation: Operation, preset?: string) {
  note.value = error.value = ''
  mode.value = operation
  if (preset) prompt.value = label(preset + 'Prompt')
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

async function loadModels() {
  try {
    models.value = editingModels(await api<VideoModel[]>('/models'), current.value)
    modelId.value = models.value[0]?.id || ''
  } catch {
    error.value = 'loadError'
  }
}

onMounted(() => {
  void loadModels()
  nextTick(syncTextareaHeight)
})
onBeforeUnmount(() => {
  disposed = true
  clearTimeout(timer)
})

async function showVersion(id: string) {
  if (busy.value) return
  busy.value = true
  try {
    const job = await api<Job>('/' + id)
    if (disposed) return
    if (job.url) {
      current.value = job
      playbackError.value = false
      prompt.value = note.value = error.value = ''
    } else {
      error.value = 'failed'
    }
  } catch {
    error.value = 'failed'
  } finally {
    busy.value = false
  }
}

async function poll(id: string) {
  if (disposed) return
  try {
    const job = await api<Job>('/' + id)
    if (disposed) return
    if (!pending(job)) {
      busy.value = false
      emit('refresh')
      if (job.status === 'completed' && job.url) {
        current.value = job
        playbackError.value = false
        prompt.value = ''
        note.value = 'version'
      } else {
        note.value = ''
        error.value = job.input_error ? 'inputError' : job.status
      }
      return
    }
  } catch {
    busy.value = false
    note.value = 'waiting'
    return
  }
  timer = setTimeout(() => poll(id), 5000)
}

async function submit() {
  if (busy.value || !model.value || !prompt.value.trim()) return
  busy.value = true
  error.value = note.value = ''
  requestId ||= Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
  try {
    const id = await submitEdit(current.value, model.value, mode.value, prompt.value, requestId)
    emit('refresh')
    note.value = 'waiting'
    await poll(id)
  } catch (e) {
    error.value = e instanceof Error && ['inputDuration', 'failed'].includes(e.message) ? e.message : 'probe'
    busy.value = false
  }
}
</script>

<template>
  <MediaPreview
    video
    :src="current.url || ''"
    :title="label(model ? 'editor' : 'videoTitle')"
    :alt="label('videoTitle')"
    :busy="busy"
    :busy-text="label(note === 'waiting' ? 'running' : 'submitting')"
    :meta-badge="videoMetaBadge"
    @close="emit('close')"
    @media-error="playbackError = true"
  >
    <template #header-extra>
      <button
        v-if="current.source_id"
        type="button"
        class="header-version-pill"
        :disabled="busy"
        @click="showVersion(current.source_id)"
      >
        <ArrowUndoOutline aria-hidden="true" />
        <span>{{ label('back') }}</span>
      </button>
    </template>

    <button v-if="playbackError" type="button" class="playback-retry-banner" @click="showVersion(current.id)">
      <RefreshOutline aria-hidden="true" />
      <span>{{ label('unsupported') }} · {{ label('refresh') }}</span>
    </button>

    <form v-if="model" class="image-edit-panel" :aria-busy="busy" @submit.prevent="submit">
      <div class="image-edit-top-row">
        <div class="image-edit-presets">
          <template v-if="modes.includes('edit')">
            <button
              v-for="(icon, key) in presets"
              :key="key"
              type="button"
              :disabled="busy"
              :class="{ 'is-selected': isPresetActive(key) }"
              @click="choose('edit', key)"
            >
              <component :is="icon" aria-hidden="true" />
              <span>{{ label(key) }}</span>
            </button>
          </template>
          <button
            v-for="action in modes.filter((m) => m !== 'edit' || mode !== 'edit')"
            :key="action"
            type="button"
            :disabled="busy"
            :class="{ 'is-selected': mode === action }"
            @click="choose(action)"
          >
            <component :is="action === 'extend' ? TimeOutline : FilmOutline" aria-hidden="true" />
            <span>{{ label(action) }}</span>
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
          rows="1"
          maxlength="8000"
          :placeholder="label(mode + 'Hint')"
          :aria-label="label(mode + 'Hint')"
          @input="syncTextareaHeight"
          @keydown.ctrl.enter.prevent="submit"
          @keydown.meta.enter.prevent="submit"
        />
        <button
          type="submit"
          class="image-edit-submit"
          :aria-label="label(mode)"
          :disabled="busy || !prompt.trim()"
        >
          <span v-if="busy" class="image-edit-spinner" />
          <ArrowUpOutline v-else aria-hidden="true" />
          <span>{{ label(busy ? 'submitting' : mode) }}</span>
        </button>
      </div>

      <div class="image-edit-footer">
        <div class="footer-left">
          <div v-if="models.length > 1" class="model-select-wrap">
            <select v-model="modelId" :disabled="busy" :aria-label="label('editModel')">
              <option v-for="item in models" :key="item.id" :value="item.id">{{ item.displayName }}</option>
            </select>
            <span class="model-select-caret" aria-hidden="true">▾</span>
          </div>
          <span v-else class="model-chip">{{ model.displayName }}</span>

          <span class="footer-status" :class="{ 'is-highlight': Boolean(note) }" role="status">
            {{ label(note || 'sourceFee') }}
          </span>
        </div>

        <div class="footer-right">
          <button
            v-if="current.source_id"
            type="button"
            class="version-back-btn"
            :disabled="busy"
            @click="showVersion(current.source_id)"
          >
            <ArrowUndoOutline aria-hidden="true" />
            <span>{{ label('back') }}</span>
          </button>
          <span class="kbd-hint" aria-hidden="true">{{ shortcutLabel }}</span>
        </div>
      </div>

      <p v-if="error" class="image-edit-error" role="alert">{{ label(error) }}</p>
    </form>

    <p v-else-if="error" class="standalone-error" role="alert">{{ label(error) }}</p>
  </MediaPreview>
</template>

<style scoped src="../media-edit.css"></style>
<style scoped>
.image-edit-panel {
  max-height: 46dvh;
  overflow-y: auto;
}

.header-version-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 26px !important;
  height: 26px;
  padding: 0 10px !important;
  border-radius: 999px !important;
  border: 1px solid rgb(122 170 255 / 26%) !important;
  background: rgb(79 140 255 / 12%) !important;
  color: #bcd4ff !important;
  font-size: 12px;
  font-weight: 500;
}

.header-version-pill svg {
  width: 13px !important;
  height: 13px !important;
}

.header-version-pill:hover:not(:disabled) {
  background: rgb(79 140 255 / 22%) !important;
  color: #ffffff !important;
}

.playback-retry-banner {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  margin: 0 auto;
  padding: 8px 14px;
  border-radius: 999px;
  border: 1px solid rgb(251 191 36 / 30%);
  background: rgb(245 158 11 / 12%);
  color: #fde68a;
  font-size: 12.5px;
  cursor: pointer;
}

.playback-retry-banner svg {
  width: 15px;
  height: 15px;
}

.standalone-error {
  margin: 0 auto;
  padding: 8px 14px;
  border-radius: 10px;
  background: rgb(239 68 68 / 12%);
  border: 1px solid rgb(248 113 113 / 26%);
  color: #fca5a5;
  font-size: 12.5px;
}
</style>
