import { editLabels } from './editLabels'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { authenticatedHeaders } from '../../../api/authHeaders'
import { useLocale } from '../../../composables/i18n'

export type Operation = 'edit' | 'reference' | 'extend'
export interface VideoModel {
  id: string
  displayName: string
  video: { operations?: Operation[]; resolution: string; ratio: string; duration?: number; maxDuration: number; firstFrame: boolean }
}
export interface Job {
  id: string
  model_id?: string
  operation?: Operation
  source_id?: string
  input_error?: boolean
  object_path?: string
  session?: string
  message?: string
  model: string
  status: string
  can_retry_save?: boolean
  url?: string
  resolution?: string
  seconds?: number
  created_at: string
}
const messages: Record<string, string[]> = {
  ...editLabels,
  preview: ['\u9884\u89c8', 'Preview'],
  video: ['\u89c6\u9891\u751f\u6210', 'Video generation'],
  resolution: ['\u5206\u8fa8\u7387', 'Resolution'],
  image: ['\u6309\u5f20', 'Per image'],
  second: ['\u6309\u79d2', 'Per second'],
  request: ['\u6309\u6b21', 'Per request'],
  tokens: ['\u6bcf\u767e\u4e07Token', 'Per million tokens'],
  in: ['\u8f93\u5165', 'Input'],
  out: ['\u8f93\u51fa', 'Output'],
  default: ['\u9ed8\u8ba4', 'Default'],
  duration: ['\u751f\u6210\u65f6\u957f\uff08\u79d2\uff09', 'Duration (s)'],
  optional: ['\u7559\u7a7a\u5219\u7531\u6a21\u578b\u51b3\u5b9a', 'Model default'],
  ratio: ['\u5bbd\u9ad8\u6bd4', 'Aspect ratio'],
  frame: ['\u652f\u6301\u4e0a\u4f20\u9996\u5e27\u56fe\u7247', 'Allow first-frame images'],
  advanced: ['\u9ad8\u7ea7\u8bbe\u7f6e', 'Advanced settings'],
  maxDuration: ['\u65f6\u957f\u4e0a\u9650\uff08\u79d2\uff09', 'Duration limit (s)'],
  interval: ['\u67e5\u8be2\u95f4\u9694\uff08\u79d2\uff09', 'Poll interval (s)'],
  timeout: ['\u8d85\u65f6\uff08\u79d2\uff09', 'Timeout (s)'],
  model: ['\u6a21\u578bID', 'Model ID'],
  images: ['\u5f20', 'images'],
  seconds: ['\u79d2', 's'],
  queued: ['\u6392\u961f\u4e2d', 'Queued'],
  submitting: ['\u6b63\u5728\u63d0\u4ea4', 'Submitting'],
  running: ['\u6b63\u5728\u751f\u6210\u89c6\u9891', 'Generating video'],
  saving: ['\u6b63\u5728\u4fdd\u5b58\u89c6\u9891', 'Saving video'],
  completed: ['\u5df2\u5b8c\u6210', 'Completed'],
  save_failed: ["\u89c6\u9891\u5df2\u751f\u6210\uff0c\u4f46\u4fdd\u5b58\u5931\u8d25", "Video generated, but saving failed"],
  retrySave: ["\u91cd\u65b0\u4fdd\u5b58", "Retry save"],
  retryError: ["\u6682\u65f6\u65e0\u6cd5\u91cd\u65b0\u4fdd\u5b58\uff0c\u8bf7\u5237\u65b0\u540e\u518d\u8bd5", "Unable to retry saving. Refresh and try again."],
  failed: [
    '\u64cd\u4f5c\u5931\u8d25\uff0c\u8bf7\u68c0\u67e5\u914d\u7f6e\u6216\u8054\u7cfb\u7ba1\u7406\u5458',
    'Failed. Check the settings or contact your administrator.',
  ],
  uncertain: [
    '\u672a\u786e\u8ba4\u7ed3\u679c\uff0c\u8bf7\u5148\u6838\u5bf9\u4f9b\u5e94\u5546\u4efb\u52a1\uff0c\u907f\u514d\u91cd\u590d\u4ed8\u8d39',
    'Outcome unknown. Check the provider before retrying.',
  ],
  cancelled: ['\u5df2\u53d6\u6d88', 'Cancelled'],
  timed_out: [
    '\u7b49\u5f85\u8d85\u65f6\uff0c\u8bf7\u5148\u6838\u5bf9\u4f9b\u5e94\u5546\u4efb\u52a1',
    'Timed out. Check the provider before retrying.',
  ],
  library: ['\u6211\u7684\u89c6\u9891', 'My videos'],
  generate: ['\u751f\u6210\u89c6\u9891', 'Generate video'],
  describe: [
    '\u63cf\u8ff0\u573a\u666f\u3001\u955c\u5934\u8fd0\u52a8\u548c\u753b\u9762\u98ce\u683c\u2026',
    'Describe a scene, camera motion and style\u2026',
  ],
  fee: [
    '\u751f\u6210\u89c6\u9891\u53ef\u80fd\u4ea7\u751f\u6a21\u578b\u670d\u52a1\u8d39\u7528\u3002',
    'Video generation may incur provider charges.',
  ],
  download: ['\u4e0b\u8f7d', 'Download'],
  cancel: ['\u53d6\u6d88\u6392\u961f', 'Cancel queued task'],
  upload: ['\u9996\u5e27\u56fe\u7247\uff08\u6700\u59278MB\uff09', 'First frame (up to 8 MB)'],
  invalid: ['\u8bf7\u9009\u62e98MB\u4ee5\u5185\u7684\u56fe\u7247', 'Choose an image up to 8 MB'],
  refresh: ['\u5237\u65b0', 'Refresh'],
  history: ['\u6700\u8fd1\u751f\u6210', 'Recent videos'],
  pending: [
    '\u4efb\u52a1\u5df2\u63d0\u4ea4\uff0c\u5173\u95ed\u540e\u53ef\u5728\u201c\u6211\u7684\u89c6\u9891\u201d\u4e2d\u67e5\u770b\u3002',
    'Submitted. Reopen My videos to check progress.',
  ],
  unsupported: [
    '\u65e0\u6cd5\u64ad\u653e\uff0c\u8bf7\u5237\u65b0\u94fe\u63a5\u6216\u4e0b\u8f7d\u539f\u6587\u4ef6\u3002',
    'Cannot play. Refresh the link or download the file.',
  ],
  again: ['\u518d\u751f\u6210\u4e00\u6b21', 'Generate again'],
  probe: [
    '\u672a\u786e\u8ba4\u63d0\u4ea4\u7ed3\u679c\uff0c\u8bf7\u5148\u5237\u65b0\u5217\u8868\u3002',
    'Submission not confirmed. Refresh the list before retrying.',
  ],
}
export function useVideoLabels() {
  const { locale } = useLocale()
  return (key: string) => messages[key]?.[locale.value === 'en' ? 1 : 0] || key
}
export async function api<T>(path: string, body?: FormData): Promise<T> {
  const res = await fetch('/askai-api/api/videos' + path, {
    method: body ? 'POST' : 'GET',
    headers: authenticatedHeaders(),
    body,
  })
  if (!res.ok) throw new Error(String(res.status))
  return res.json()
}
export const pending = (job: Job) => ['queued', 'preparing', 'submitting', 'running', 'saving'].includes(job.status)

export function useVideos(
  active: () => boolean,
  session: () => string | undefined,
  scope: () => string,
  running: () => boolean,
  messages: () => { _id?: string; message_id?: string; role: string }[],
) {
  const hasHistory = ref(false)
  const models = ref<VideoModel[]>([]),
    jobs = ref<Job[]>([]),
    open = ref(false)
  let timer: ReturnType<typeof setTimeout> | undefined,
    version = 0
  async function reload(force = false) {
    clearTimeout(timer)
    const id = ++version
    if (!active() || !session()) return
    try {
      const rows = await api<Job[]>('?session=' + encodeURIComponent(session()!))
      if (id !== version) return
      jobs.value = rows.map((row) => {
        const old = jobs.value.find((j) => j.id === row.id)
        return !force && old?.url && row.url ? { ...row, url: old.url } : row
      })
    } catch {
      if (id !== version) return
    }
    if (jobs.value.some(pending)) timer = setTimeout(reload, 5000)
  }
  watch(
    [scope, active, session],
    async (_, __, cleanup) => {
      let stale = false
      cleanup(() => {
        stale = true
        version++
        clearTimeout(timer)
      })
      hasHistory.value = false
      jobs.value = []
      models.value = []
      open.value = false
      if (!active()) return
      try {
        const data = await api<VideoModel[]>('/models')
        if (stale) return
        models.value = data
        if (!data.length) {
          const recent = await api<{ exists: boolean }>('/history')
          if (stale) return
          hasHistory.value = recent.exists
        }
        if (data.length || hasHistory.value) void reload()
      } catch {
        /* Video availability must not block ordinary chat. */
      }
    },
    { immediate: true },
  )
  watch(running, (busy) => {
    if (!busy && models.value.length) void reload()
  })
  onBeforeUnmount(() => {
    version++
    clearTimeout(timer)
  })
  const grouped = computed(() => {
    const index = new Map<string, number>()
    messages().forEach((m, i) => {
      if (m.role !== 'assistant') return
      for (const id of [m.message_id, m._id]) if (id) index.set(id, i)
    })
    const result = new Map<number, Job[]>()
    for (const job of jobs.value) {
      const i = index.get(job.message || '') ?? -1
      const group = result.get(i) || []
      group.unshift(job)
      result.set(i, group)
    }
    return result
  })
  return { models, grouped, hasHistory, open, reload }
}
