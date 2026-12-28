<script setup lang="ts">
import VideoPreview from './VideoPreview.vue'
import { ref } from 'vue'
import { api, type Job, useVideoLabels, pending } from './videos'
const props = defineProps<{ job: Job; externalPreview?: boolean }>()
const emit = defineEmits<{ refresh: []; preview: [job: Job] }>()
const player = ref<HTMLVideoElement>()
const preview = ref(false)
function togglePreview(active: boolean) {
  if (active) player.value?.pause()
  if (active && props.externalPreview) emit('preview', props.job)
  else preview.value = active
}
const label = useVideoLabels(),
  error = ref(false)
const retrying = ref(false)
const retryError = ref(false)
async function retrySave() {
  if (retrying.value) return
  retrying.value = true
  retryError.value = false
  try {
    await api('/' + props.job.id + '/retry-save', new FormData())
  } catch {
    retryError.value = true
  } finally {
    retrying.value = false
    emit('refresh')
  }
}
async function cancel() {
  try {
    await api('/' + props.job.id + '/cancel', new FormData())
  } catch {
    /* A worker may already own the task. */
  }
  emit('refresh')
}
</script>
<template>
  <div class="video-card my-3 w-full max-w-xl overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-sm transition-shadow hover:shadow-md">
    <video
      ref="player"
      v-if="job.url"
      :key="job.url"
      controls
      playsinline
      preload="metadata"
      class="max-h-96 w-full bg-slate-950"
      :src="job.url"
      @error="error = true"
      @loadedmetadata="error = false"
    />
    <div v-if="error" class="px-4 pt-3 text-sm text-amber-700">{{ label('unsupported') }}</div>
    <div class="flex flex-wrap items-center gap-2.5 px-4 py-3 text-sm">
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-1.5 truncate font-medium text-slate-800">
          <span class="truncate">{{ job.model }}</span>
          <span v-if="job.operation" class="rounded-md bg-blue-50 px-1.5 py-0.5 text-[11px] font-medium text-blue-600">
            {{ label(job.operation) }}
          </span>
          <span v-if="job.resolution || job.seconds" class="rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600">
            {{ job.resolution }} {{ job.seconds ? job.seconds + 's' : '' }}
          </span>
        </div>
        <div class="mt-1 flex items-center gap-2 text-xs text-slate-500">
          <span
            v-if="pending(job)"
            class="h-3 w-3 animate-spin rounded-full border-2 border-blue-500 border-t-transparent"
          />
          <span>{{ label(job.input_error ? 'inputError' : job.status) }} · {{ new Date(job.created_at).toLocaleString() }}</span>
        </div>
      </div>

      <div class="flex items-center gap-1.5">
        <template v-if="job.status === 'save_failed' && job.can_retry_save">
          <span v-if="retryError" role="alert" class="text-xs text-amber-700">{{ label('retryError') }}</span>
          <button
            type="button"
            class="rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700 transition hover:bg-blue-100"
            :disabled="retrying"
            @click="retrySave"
          >
            {{ label('retrySave') }}
          </button>
        </template>
        <button
          v-if="job.status === 'queued'"
          type="button"
          class="rounded-lg border border-slate-200 px-2.5 py-1 text-xs text-slate-600 transition hover:bg-slate-100"
          @click="cancel"
        >
          {{ label('cancel') }}
        </button>
        <button
          v-if="job.url && job.object_path"
          type="button"
          class="rounded-lg bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-600 transition hover:bg-blue-100"
          @click="togglePreview(true)"
        >
          {{ label('editor') }}
        </button>
        <a
          v-if="job.url"
          :href="job.url"
          download="video.mp4"
          class="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
        >
          {{ label('download') }}
        </a>
        <button
          v-if="error"
          type="button"
          class="rounded-lg border border-slate-200 px-2.5 py-1 text-xs text-blue-600 transition hover:bg-slate-50"
          @click="emit('refresh')"
        >
          {{ label('refresh') }}
        </button>
      </div>
    </div>
    <VideoPreview v-if="preview" :job="job" @close="togglePreview(false)" @refresh="emit('refresh')" />
  </div>
</template>
