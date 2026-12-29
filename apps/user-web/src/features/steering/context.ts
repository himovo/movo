import { outputOptions } from './transitions'
import { computed, inject, provide, shallowRef, watch, type InjectionKey, type Ref } from 'vue'
import type { ChatMessage } from '../../components/chat/chatMessage'
import type { DshCodeSession, DshPendingApproval } from '../../platform/types'
import type { DshNativeSession } from '../../platform/nativeAutomationTypes'
import type { ExecutionItemV3 } from '../execution-v3/domain/model'
import { available } from './transport'
import { draftKey, retryInput, type SteeringTarget } from './contract'

interface Options {
  sessionId?: string
  userId?: string
  mainId?: string
  authToken?: string
  codeSession?: DshCodeSession | null
  nativeSession?: DshNativeSession | null
  codeApprovals?: DshPendingApproval[]
  codeHistoryReadOnly?: boolean
  codeHistoryRestoring?: boolean
  running?: boolean
  stopping?: boolean
  foreignRun?: unknown
  serverRunUnattached?: boolean
}

type Controls = {
  edit(item: ExecutionItemV3): void
  withdraw(item: ExecutionItemV3): void
  retry(run: string): void
  recover(item: ExecutionItemV3): void
  busy: Ref<boolean>
}

const key: InjectionKey<ReturnType<typeof makeContext>> = Symbol('task-steering')
export const useSteering = () => inject(key, null)

function makeContext(props: Options, messages: Ref<ChatMessage[]>, approvals: Ref<ExecutionItemV3[]>, refresh: () => void) {
  const last = computed(() => messages.value.at(-1))
  const candidate = computed<SteeringTarget | undefined>(() => {
    const msg = last.value
    if (!props.running || !props.userId || !props.sessionId || props.stopping || props.foreignRun ||
        props.serverRunUnattached || props.codeHistoryReadOnly || props.codeHistoryRestoring ||
        !msg?.message_id || msg.role !== 'assistant' || msg._connectionLostAt || msg.scheduled_run_id ||
        msg._execV3?.state.intervention) return
    const local = props.codeSession || props.nativeSession
    if (local && local.conversation_id !== props.sessionId) return
    return {
      tenant: props.mainId || 'default', user: props.userId, session: props.sessionId,
      token: props.authToken, run: msg.message_id,
      desktop: local ? { native: local.preset_id !== 'code', kernel: local.kernel_session_id } : undefined,
    }
  })
  const enabled = shallowRef('')
  const features = shallowRef({ files: false, approval: false })
  // The POST headers may arrive before the host has claimed its first prompt.
  watch([() => candidate.value && draftKey(candidate.value), () => props.authToken,
    () => last.value?._execV3?.state.runStatus], (_, __, cleanup) => {
    const target = candidate.value
    if (!target || enabled.value !== draftKey(target)) enabled.value = ''
    if (!target || enabled.value) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    cleanup(() => { stopped = true; clearTimeout(timer) })
    async function check(attempt = 0) {
      try {
        const access = await available(target!)
        if (stopped || access === null) return
        if (access) {
          features.value = access
          enabled.value = draftKey(target!)
          return
        }
      } catch (error: any) {
        if ([401, 403, 404].includes(error.response?.status)) return
      }
      if (!stopped && attempt < 3) timer = setTimeout(() => check(attempt + 1), [400, 1200, 3000][attempt])
    }
    void check()
  }, { immediate: true })
  const target = computed(() => candidate.value && draftKey(candidate.value) === enabled.value ? candidate.value : undefined)
  const actions = computed(() => !features.value.approval ? [] : target.value?.desktop
    ? (props.codeApprovals || []).filter(a => a.session_id === target.value?.desktop?.kernel)
      .map(a => ({ id: a.approval_id, label: a.tool_name }))
    : approvals.value.map(a => ({ id: a.id, label: a.payload.display_name || a.payload.name || '' })))
  const outputs = computed(() => outputOptions(last.value?._execV3?.visibleItems.value || []))
  const controls = shallowRef<Controls>()
  const context = {
    controls, target, actions, outputs, refresh, features, running: computed(() => !!props.running),
    current: (id: string) => last.value?._execV3?.state.items[id],
    retry: (run: string) => retryInput(messages.value, run),
  }
  return context
}

export function provideSteering(...args: Parameters<typeof makeContext>) {
  provide(key, makeContext(...args))
}
