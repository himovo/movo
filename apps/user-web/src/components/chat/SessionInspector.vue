<script setup lang="ts">
import { workspaceLauncher } from '../../composables/desktop/useWorkspaceLauncher'
import { computed, inject, ref, watch, onUnmounted } from 'vue'
import type { ChatMessage } from './chatMessage'
import { sessionInspector } from '../../locales/sessionInspector'
import { inspectorAnchor } from './inspectorAnchor'
import { sideConversations, type SideConversation } from '../../api/sessions'
import ListOutline from '@vicons/ionicons5/es/ListOutline'
import PinOutline from '@vicons/ionicons5/es/PinOutline'
import CloseOutline from '@vicons/ionicons5/es/CloseOutline'
import ServerOutline from '@vicons/ionicons5/es/ServerOutline'
import DesktopOutline from '@vicons/ionicons5/es/DesktopOutline'
import ChevronDownOutline from '@vicons/ionicons5/es/ChevronDownOutline'
import LayersOutline from '@vicons/ionicons5/es/LayersOutline'
import ConstructOutline from '@vicons/ionicons5/es/ConstructOutline'
import ShieldCheckmarkOutline from '@vicons/ionicons5/es/ShieldCheckmarkOutline'
import GitBranchOutline from '@vicons/ionicons5/es/GitBranchOutline'
import ChatbubblesOutline from '@vicons/ionicons5/es/ChatbubblesOutline'
import AddOutline from '@vicons/ionicons5/es/AddOutline'

const props = defineProps<{
  sessionId: string; messages: readonly ChatMessage[]; locale: 'zh' | 'en'; running: boolean
  workspace?: string; local: boolean; shared?: boolean; sideForkAllowed?: boolean; authToken?: string; userId?: string; mainId?: string
}>()
const open = ref(false)
const t = computed(() => sessionInspector[props.locale])
const groups = computed(() => {
  const items = props.messages.flatMap(message => {
    const state = message._execV3?.state
    return state ? state.order.map(id => state.items[id]).filter(Boolean) : []
  })
  return (['subagent', 'tool', 'approval'] as const).map(kind => ({
    kind, icon: { subagent: LayersOutline, tool: ConstructOutline, approval: ShieldCheckmarkOutline }[kind],
    title: kind === 'subagent' ? t.value.agents : kind === 'tool' ? t.value.tools : t.value.approval,
    rows: items.filter(item => item.kind === kind),
  })).filter(group => group.rows.length)
})
const changes = computed(() => props.messages.flatMap(m => m._codeChanges?.undone ? [] : m._codeChanges?.files ?? []))
const emit = defineEmits<{ 'open-side': [child: SideConversation] }>()
const allowed = computed(() => !props.local && !props.shared && props.userId && props.authToken)
const activeCount = computed(() => groups.value.reduce((sum, g) =>
  sum + g.rows.filter(row => ['running', 'blocked'].includes(row.status)).length, 0))
const trigger = ref<HTMLButtonElement>()
const panel = ref<HTMLElement>()
const pinned = ref(localStorage.getItem('movo.session.pinned') === '1')
open.value = pinned.value
const children = ref<SideConversation[]>([])
const busy = ref(false)
const error = ref(false)
let disposed = false
onUnmounted(() => { disposed = true })

function togglePin() {
  pinned.value = !pinned.value
  localStorage.setItem('movo.session.pinned', pinned.value ? '1' : '0')
}
function close() {
  open.value = false
  trigger.value?.focus({ preventScroll: true })
}
function choose(child: SideConversation, index: number) {
  emit('open-side', { id: child.id, title: t.value.side + ' ' + index })
  if (!pinned.value) open.value = false
}
const launcher = inject(workspaceLauncher)
const canFork = computed(() => Boolean(allowed.value && props.sideForkAllowed))
watch(canFork, (enabled, _, cleanup) => {
  if (!enabled || !launcher) return
  const entry = { sessionId: props.sessionId, busy, create: () => load(true, true) }
  launcher.fork.value = entry
  cleanup(() => { if (launcher.fork.value === entry) launcher.fork.value = undefined })
}, { immediate: true })
async function load(create = false, fromLauncher = false) {
  if (!allowed.value || (create && !canFork.value) || busy.value) return
  busy.value = true
  error.value = false
  try {
    if (fromLauncher && !open.value) {
      children.value = await sideConversations(props.sessionId, props.authToken!, false)
      if (disposed || !canFork.value) return
    }
    const rows = await sideConversations(props.sessionId, props.authToken!, create)
    if (disposed) return
    if (!create) children.value = rows
    else if (rows[0]) {
      children.value.unshift(rows[0])
      if (fromLauncher || open.value) choose(rows[0], children.value.length)
    }
  } catch (cause) {
    error.value = true
    if (fromLauncher) throw cause
  }
  finally { busy.value = false }
}
watch(open, (visible, _, cleanup) => {
  if (!visible) return
  if (allowed.value) void load()
  function outside(event: PointerEvent) {
    if (pinned.value) return
    if (!panel.value?.contains(event.target as Node) && !trigger.value?.contains(event.target as Node)) open.value = false
  }
  function escape(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented || document.querySelector('[aria-modal=true]')) return
    event.stopPropagation()
    event.preventDefault()
    close()
  }
  document.addEventListener('pointerdown', outside)
  document.addEventListener('keydown', escape, true)
  cleanup(() => {
    document.removeEventListener('pointerdown', outside)
    document.removeEventListener('keydown', escape, true)
  })
}, { immediate: true })
</script>

<template>
  <Teleport v-if="inspectorAnchor" :to="inspectorAnchor">
    <button ref="trigger" class="session-trigger" :aria-expanded="open" :title="t.status"
      :aria-label="t.status + ' · ' + (running ? t.running : t.idle)" @click="open = !open">
      <ListOutline /><span v-if="running" class="signal">{{ activeCount || '' }}</span>
    </button>
  </Teleport>
  <Transition name="slide">
    <aside v-if="open" ref="panel" class="inspector" :aria-label="t.status">
      <header><strong>{{ t.status }}</strong>
        <button class="pin" :aria-label="pinned ? t.unpin : t.pin" :aria-pressed="pinned" :title="pinned ? t.unpin : t.pin" @click="togglePin"><PinOutline /></button>
        <button :aria-label="t.close" @click="close"><CloseOutline /></button>
      </header>
      <div class="body">
        <div class="environment">
          <component :is="local ? DesktopOutline : ServerOutline" />
          <b :title="workspace">{{ workspace || (local ? t.local : t.server) }}</b>
          <span :class="{ live: running }">{{ running ? t.running : t.idle }}</span>
        </div>
        <details v-for="group in groups" :key="group.kind" :open="group.kind !== 'tool' || running">
          <summary><component :is="group.icon" />{{ group.title }}<small>{{ group.rows.length }}</small><ChevronDownOutline /></summary>
          <div v-for="(item, index) in group.rows" :key="index" class="record">
            <span>{{ item.payload.display_name || item.payload.name || item.payload.goal || item.payload.summary || group.title }}</span>
            <em :class="item.status">{{ t[item.status] }}</em>
          </div>
        </details>
        <details v-if="changes.length">
          <summary><GitBranchOutline />{{ t.changes }}<small>{{ changes.length }}</small><ChevronDownOutline /></summary>
          <div v-for="(file, i) in changes" :key="i" class="record">{{ file.path }}</div>
        </details>
        <section v-if="allowed">
          <h3><ChatbubblesOutline />{{ t.side }}<small v-if="children.length">{{ children.length }}</small></h3>
          <p v-if="!children.length && !error">{{ busy ? t.loading : t.note }}</p>
          <button v-if="error" role="alert" @click="load()">{{ t.error }} · {{ t.retry }}</button>
          <button v-for="(child, i) in children" :key="child.id" class="child" @click="choose(child, children.length - i)">
            <small>{{ children.length - i }}</small><b :title="child.title">{{ child.title || t.side }}</b>
          </button>
          <button v-if="canFork" class="fork" :disabled="busy" @click="load(true)"><AddOutline />{{ t.fork }}</button>
        </section>
        <p v-else-if="!groups.length && !changes.length">{{ t.history }}</p>
      </div>
    </aside>
  </Transition>
</template>
<style scoped src="./sessionInspector.css"></style>
