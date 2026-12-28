<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { NModal } from 'naive-ui'
import VideoPreview from './VideoPreview.vue'
import VideoCard from './VideoCard.vue'
import { api, type Job, type VideoModel, useVideoLabels, pending } from './videos'
const props = defineProps<{ models: VideoModel[]; session?: string }>()
const emit = defineEmits<{ close: []; refresh: [] }>()
const previewing = ref<Job>()
const label = useVideoLabels()
const modelId = ref(props.models[0]?.id),
  prompt = ref(''),
  ratio = ref(''),
  resolution = ref(''),
  duration = ref<number>()
const jobs = ref<Job[]>([]),
  frame = ref<File>(),
  busy = ref(false),
  note = ref('')
const model = computed(() => props.models.find((m) => m.id === modelId.value)?.video)
watch(
  model,
  (v) => {
    frame.value = undefined
    duration.value = v?.duration
    ratio.value = v?.ratio || ''
    resolution.value = v?.resolution || ''
  },
  { immediate: true },
)
let timer: ReturnType<typeof setTimeout> | undefined,
  alive = true,
  serial = 0,
  key = ''
onBeforeUnmount(() => {
  alive = false
  clearTimeout(timer)
})
async function refresh(force = true) {
  const turn = ++serial
  clearTimeout(timer)
  try {
    const list = await api<Job[]>('')
    if (!alive || turn !== serial) return
    jobs.value = list.map((j) => {
      const prev = jobs.value.find((o) => o.id === j.id)
      return !force && prev?.url && j.url ? { ...j, url: prev.url } : j
    })
  } catch {
    note.value = 'failed'
  }
  if (alive && turn === serial && jobs.value.some(pending)) timer = setTimeout(() => refresh(false), 5000)
}
function refreshBoth() {
  void refresh()
  emit('refresh')
}
void refresh()
watch([modelId, prompt, ratio, resolution, duration, frame], () => {
  key = ''
  note.value = ''
})
async function submit() {
  if (busy.value || !prompt.value.trim()) return
  if (frame.value && frame.value.size > 8388608) {
    note.value = 'invalid'
    return
  }
  busy.value = true
  key ||= Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
  const body = new FormData()
  for (const [k, v] of Object.entries({
    prompt: prompt.value,
    request_id: key,
    session: props.session,
    model_id: modelId.value,
    duration: duration.value,
    resolution: resolution.value,
    ratio: ratio.value,
  }))
    if (v) body.set(k, String(v))
  if (frame.value) body.set('image', frame.value)
  try {
    await api('', body)
    key = ''
    note.value = 'pending'
    emit('refresh')
    await refresh()
  } catch (e) {
    note.value = e instanceof Error && /^4/.test(e.message) ? 'failed' : 'probe'
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <NModal
    show
    :trap-focus="!previewing"
    :close-on-esc="!previewing"
    preset="card"
    :title="label('library')"
    style="width: min(640px, 94vw)"
    @update:show="emit('close')"
  >
    <div class="max-h-[76vh] overflow-auto px-1">
      <form v-if="model" class="studio" @submit.prevent="submit">
        <fieldset :disabled="busy" class="grid gap-3">
          <textarea required v-model="prompt" rows="3" maxlength="8000" :placeholder="label('describe')" />
          <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <label>
              <span>{{ label('editModel') }}</span>
              <select v-model="modelId">
                <option v-for="m in models" :value="m.id" :key="m.id">{{ m.displayName }}</option>
              </select>
            </label>
            <label>
              <span>{{ label('resolution') }}</span>
              <input v-model="resolution" placeholder="720P" pattern="[0-9]{3,4}P|4K|[0-9]{3,4}x[0-9]{3,4}" />
            </label>
          </div>
          <div class="grid grid-cols-2 gap-2.5">
            <label>
              <span>{{ label('ratio') }}</span>
              <select v-model="ratio">
                <option value="">{{ label('default') }}</option>
                <option v-for="r in ['16:9', '9:16', '1:1', '4:3', '3:4']" :key="r">{{ r }}</option>
              </select>
            </label>
            <label>
              <span>{{ label('duration') }}</span>
              <input
                v-model.number="duration"
                type="number"
                min="1"
                :max="model.maxDuration"
                :placeholder="label('default')"
              />
            </label>
          </div>
          <label v-if="model.firstFrame" class="upload-box">
            <span>{{ label('upload') }}</span>
            <input
              type="file"
              :key="modelId"
              accept="image/png,image/jpeg,image/webp"
              @change="frame = ($event.target as HTMLInputElement).files?.[0]"
            />
          </label>
          <div class="flex items-center justify-between gap-3 pt-1">
            <span class="text-xs text-slate-500">{{ label('fee') }}</span>
            <button
              class="submit-btn shrink-0 rounded-xl px-5 py-2 text-sm font-semibold text-white disabled:opacity-45"
              :disabled="busy || !prompt.trim()"
            >
              {{ label(busy ? 'submitting' : note === 'pending' ? 'again' : 'generate') }}
            </button>
          </div>
        </fieldset>
      </form>
      <p v-if="note" class="mt-2.5 rounded-xl bg-blue-50 px-3 py-2 text-xs font-medium text-blue-700" role="status">
        {{ label(note) }}
      </p>
      <div class="mt-5 mb-1 flex items-center justify-between">
        <strong class="text-sm text-slate-800">{{ label('history') }}</strong>
        <button
          type="button"
          class="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 transition hover:bg-slate-50"
          @click="refresh()"
        >
          {{ label('refresh') }}
        </button>
      </div>
      <VideoCard
        v-for="job in jobs"
        :job="job"
        :key="job.id"
        external-preview
        @preview="previewing = $event"
        @refresh="refreshBoth"
      />
    </div>
  </NModal>
  <VideoPreview v-if="previewing" :job="previewing" @close="previewing = undefined" @refresh="refreshBoth" />
</template>
<style scoped>
.studio {
  padding: 16px;
  background: linear-gradient(180deg, #f8fafd 0%, #f3f6fb 100%);
  border: 1px solid #e1e8f2;
  border-radius: 16px;
  box-shadow: inset 0 1px 0 #ffffff;
}
.studio label {
  display: block;
  color: #52647c;
  font-size: 12px;
  font-weight: 500;
}
.studio :is(input, select, textarea) {
  display: block;
  width: 100%;
  min-width: 0;
  border: 1px solid #d8e2ef;
  border-radius: 10px;
  background: #ffffff;
  padding: 8.5px 11px;
  color: #1e293b;
  font-size: 13.5px;
  transition: border-color 140ms ease, box-shadow 140ms ease;
}
.studio label :is(input, select) {
  margin-top: 5px;
}
.studio :is(input, textarea, select):focus {
  outline: none;
  border-color: #6ea3ff;
  box-shadow: 0 0 0 3px rgb(59 130 246 / 12%);
}
.upload-box input[type='file'] {
  padding: 7px 10px;
  background: #f8fafc;
  border-style: dashed;
  font-size: 12.5px;
}
.submit-btn {
  background: linear-gradient(180deg, #3b82f6 0%, #2563eb 100%);
  box-shadow: 0 3px 10px rgb(37 99 235 / 24%);
}
.submit-btn:hover:not(:disabled) {
  filter: brightness(1.05);
}
</style>
