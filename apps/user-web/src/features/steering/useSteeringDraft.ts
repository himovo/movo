import { saveDraft, takeDraft } from './draftCache'
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch, type Ref } from 'vue'
import { useDialog, useMessage } from 'naive-ui'
import { t } from '../../composables/i18n'
import { createClientUuid } from '../../utils/clientUuid'
import type { PendingDocument } from '../../components/chat/types'
import type { PendingImage } from '../../components/chat/useComposerAttachments'
import type { KnowledgeReference } from '../../api/knowledgeReferences'
import type { ExecutionItemV3 } from '../execution-v3/domain/model'
import { draftKey, editable, type Change, type Draft, type Receipt } from './contract'
import { useSteering } from './context'
import { lookup, submit } from './transport'

const blank = (): Draft => ({ text: '', images: [], documents: [], references: [] })
const populated = (d: Draft) => !!(d.text.trim() || d.images.length || d.documents.length || d.references.length)

interface Editor {
  text: Ref<string>
  images: Ref<PendingImage[]>
  documents: Ref<PendingDocument[]>
  references: Ref<KnowledgeReference[]>
  focus(): void
  blocked(): boolean
  owner(): string
  reset(): void
}

export function useSteeringDraft(editor: Editor) {
  const context = useSteering()
  const notify = useMessage()
  const dialog = useDialog()
  const target = computed(() => context?.target.value)
  const key = computed(() => target.value && draftKey(target.value))
  const busy = ref(false)
  const pending = shallowRef<{ change: Change; draft: Draft }>()
  const editing = shallowRef<ExecutionItemV3>()
  const approval = ref('')
  const replaces = ref<string[]>([])
  const saved = shallowRef<Draft>()
  const versions = new Map<string, { revision: number; draft: Draft }>()
  let savedRun: string | undefined
  let normal: Draft | undefined
  let epoch = 0

  function read(): Draft {
    return { text: editor.text.value, images: editor.images.value.map(x => x.file),
      documents: [...editor.documents.value], references: [...editor.references.value] }
  }
  function write(d: Draft, focus = false) {
    editor.reset()
    for (const file of editor.images.value) URL.revokeObjectURL(file.previewUrl)
    editor.images.value = d.images.map(file => ({ file, previewUrl: URL.createObjectURL(file) }))
    editor.documents.value = [...d.documents]
    editor.references.value = [...d.references]
    editor.text.value = d.text
    editing.value = undefined
    approval.value = ''
    replaces.value = []
    if (focus) void nextTick(editor.focus)
  }

  function restore(d?: Draft) {
    if (!d || editor.blocked() || context?.running.value) return
    if (populated(read())) return notify.warning(t('steer.notEmpty'))
    write(d, true)
    if (d === saved.value) {
      saved.value = undefined
      if (savedRun) takeDraft(editor.owner(), savedRun)
      savedRun = undefined
    }
  }

  watch([key, editor.owner], ([run, owner], [oldRun, oldOwner]) => {
    if (run === oldRun && owner === oldOwner) return
    ++epoch
    busy.value = false
    pending.value = undefined
    versions.clear()
    if (owner !== oldOwner) {
      saved.value = undefined
      savedRun = undefined
    }
    if (oldRun) {
      const remaining = read()
      if (oldOwner && populated(remaining)) {
        saveDraft(oldOwner, oldRun, remaining)
        if (owner === oldOwner) {
          saved.value = remaining
          savedRun = oldRun
        }
      }
      write(owner === oldOwner && normal ? normal : blank())
      normal = undefined
    }
    if (run) {
      normal = read()
      const resumed = takeDraft(owner, run)
      if (resumed === saved.value) saved.value = undefined

      write(resumed || blank())
    }
  }, { immediate: true })
  watch(() => context?.actions.value, actions => {
    if (!actions?.some(a => a.id === approval.value)) approval.value = ''
  })
  watch(() => context?.outputs.value, outputs => {
    replaces.value = replaces.value.filter(id => outputs?.some(o => o.id === id))
  })

  function edit(item: ExecutionItemV3, confirmed = false) {
    if (!editable(item, target.value) || busy.value || pending.value || editor.blocked()) return
    if (populated(read())) return notify.warning(t('steer.notEmpty'))
    const cached = versions.get(item.payload.steering_id)
    const previous = cached?.revision === item.payload.revision ? cached?.draft : undefined
    if (!previous && (item.payload.attachments?.length || item.payload.references?.length)) {
      if (!confirmed) {
        const started = epoch
        const revision = item.payload.revision
        dialog.warning({
          title: t('steer.edit'), content: t('steer.reattach'),
          positiveText: t('steer.continue'), negativeText: t('steer.back'),
          onPositiveClick() {
            const current = context?.current(item.id)
            if (started !== epoch || !current || current.payload.revision !== revision ||
                !editable(current, target.value)) return notify.warning(t('steer.conflict'))
            edit(current, true)
          },
        })
        return
      }
    }
    write(previous || { ...blank(), text: item.payload.text || '' }, true)
    editing.value = item
    replaces.value = [...(item.payload.replaces || [])]
  }

  async function perform(change: Change, draft: Draft, statusOnly = false) {
    const active = target.value
    if (!active || editor.blocked() || busy.value) return
    busy.value = true
    const start = epoch
    const stale = () => start !== epoch || editor.blocked() || key.value !== draftKey(active)
    try {
      const result: Receipt = statusOnly ? await lookup(active, change.request_id)
        : await submit(active, change, draft, stale)
      if (start !== epoch) return
      if (!result?.phase || result.phase === 'unknown') throw new Error('unknown')
      pending.value = undefined
      if (['discarded', 'failed', 'superseded'].includes(result.phase)) throw new Error('conflict')
      if (change.method === 'DELETE') {
        versions.delete(result.steering_id)
        if (editing.value?.payload.steering_id === result.steering_id) write(blank())
      } else {
        versions.set(result.steering_id, { revision: result.revision, draft })
        write(blank(), true)
      }
      if (change.approval_action_id) {
        context?.refresh()
        if (result.approval_status !== 'rejected') notify.warning(t('steer.partial'))
      }
    } catch (error: any) {
      if (start !== epoch) return
      if (error.message === 'unknown' || statusOnly && pending.value) {
        pending.value = { change, draft }
        notify.warning(t('steer.unknown'))
      } else {
        const code = error.response?.status ?? (/conflict|claimed|turn_not_steerable/i.test(error.message) ? 409 : 0)
        if (code === 409 && editing.value) editing.value = undefined
        notify.warning(t([413, 429].includes(code) ? 'steer.limit' : code === 409 ? 'steer.conflict' : 'steer.failed'))
      }
    } finally {
      if (start === epoch) busy.value = false
    }
  }

  function send() {
    const draft = read()
    if (!populated(draft) || pending.value) return
    const item = editing.value?.payload
    void perform({
      method: item ? 'PATCH' : 'POST', request_id: createClientUuid(),
      steering_id: item?.steering_id, expected_revision: item?.revision,
      approval_action_id: approval.value || undefined, replaces: [...replaces.value],
    }, draft)
  }
  function withdraw(item: ExecutionItemV3) {
    if (pending.value || !editable(item, target.value)) return
    void perform({ method: 'DELETE', request_id: createClientUuid(), steering_id: item.payload.steering_id,
      expected_revision: item.payload.revision }, blank())
  }
  function retry(run: string) {
    const data = context?.retry(run)
    if (!data) return
    if (data.reattach) notify.warning(t('steer.reselect'))
    restore({ ...blank(), text: data.text, references: data.references })
  }
  function recover(item: ExecutionItemV3) {
    const payload = item.payload
    if (!['failed', 'discarded'].includes(payload.phase) || typeof payload.text !== 'string') return
    if (payload.attachments?.length || payload.references?.length) notify.warning(t('steer.reselect'))
    restore({ ...blank(), text: payload.text })
  }
  if (context) context.controls.value = { busy, edit, withdraw, retry, recover }
  watch(() => context?.running.value, running => {
    if (!running && !saved.value) saved.value = takeDraft(editor.owner())
  }, { immediate: true })
  onBeforeUnmount(() => {
    ++epoch
    if (key.value && populated(read())) saveDraft(editor.owner(), key.value, read())
    if (context) context.controls.value = undefined
  })
  return {
    hasContent: computed(() => populated(read())), editing, busy, approval, replaces, saved, pending,
    cancel: () => write(blank(), true), restore: () => restore(saved.value), send,
    check: () => pending.value && perform(pending.value.change, pending.value.draft, true),
  }
}
