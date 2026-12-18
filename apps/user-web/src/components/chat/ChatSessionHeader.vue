<template>
  <header class="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-gray-200 bg-white px-4">
    <span class="min-w-0 flex-1 truncate text-[13px] font-semibold text-slate-700" :title="headerTitle">{{ headerTitle }}</span>
    <div class="flex shrink-0 items-center gap-1">
      <span :ref="mountInspectorAnchor" class="flex empty:hidden" />
      <ConversationPluginViews v-if="detail && viewerMode === 'owner' && sessionId && (!detail?.execution_location || detail.execution_location === 'server')" :session-id="sessionId" :user-id="userId" :main-id="mainId" />
      <button
        v-if="detail && (viewerMode === 'participant' || canShare)"
        type="button"
        class="relative grid h-9 w-9 place-items-center rounded-lg border-0 bg-transparent text-slate-600 transition-colors hover:bg-gray-100 hover:text-blue-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-200"
        :aria-label="shareControlLabel"
        :title="shareControlLabel"
        @click="shareDialogOpen = true"
      >
        <svg v-if="viewerMode === 'owner' && participantCount === 0" class="h-[18px] w-[18px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" x2="12" y1="2" y2="15"/>
        </svg>
        <svg v-else class="h-[18px] w-[18px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>
        </svg>
        <span v-if="participantCount > 0" class="absolute top-px right-px min-w-[14px] rounded-full border border-white bg-blue-600 px-[3px] text-center text-[8px] leading-[12px] text-white">{{ participantCount > 99 ? '99+' : participantCount }}</span>
      </button>
    </div>
    <SessionShareDialog
      :show="shareDialogOpen"
      :mode="viewerMode"
      :session-id="sessionId"
      :members-revision="refreshToken"
      @update:show="shareDialogOpen = $event"
      @removed="reloadDetail"
      @revoked="reloadDetail"
      @left="onLeft"
    />
  </header>
</template>

<script setup lang="ts">
import { mountInspectorAnchor } from '../chat/inspectorAnchor'
import { computed, ref, watch } from 'vue'
import SessionShareDialog from '../session/SessionShareDialog.vue'
import ConversationPluginViews from './ConversationPluginViews.vue'
import { sessionHeaderDetail, type SessionHeaderDetail } from '../../composables/sessionHeaderState'
import { getSession } from '../../api/sessions'
import { t } from '../../composables/i18n'

const props = defineProps<{
  sessionId: string | null
  sessionHeader?: SessionHeaderDetail | null
  sessionRefreshing?: boolean
  /** Pre-fetch title from the parent's session list (same source as the desktop chrome title). */
  title: string
  /** Viewer identity for the detail fetch's userId query param; the server resolves the viewer from the bearer token. */
  userId: string
  mainId: string
  authToken: string | null
  /** T7 re-entrancy: the store's membersRevision for this session; a change
   *  refetches the authoritative detail so the participant count repaints on
   *  members.changed. Optional so desktop/other embedders stay valid. */
  refreshToken?: number
}>()

// T24 wiring: left hands off to the parent (App.vue), which clears the leaved
// session's pane and refreshes the session lists; the header unmounts with it.
const emit = defineEmits<{ left: [sessionId: string] }>()
const detail = ref<SessionHeaderDetail | null>(null)
const shareDialogOpen = ref(false)
let detailSequence = 0
let revision: number | undefined

watch([() => props.sessionId, () => props.userId, () => props.mainId, () => props.authToken],
  ([sessionId, user, tenant, token], previous) => {
    detailSequence++
    revision = props.refreshToken
    detail.value = null
    shareDialogOpen.value = false
    if (!sessionId) return
    const viewerChanged = previous.length && (user !== previous[1] || tenant !== previous[2] || token !== previous[3])
    if (!viewerChanged && props.sessionHeader?.id === sessionId) {
      detail.value = props.sessionHeader
    } else if (viewerChanged || (props.sessionHeader === undefined && !props.sessionRefreshing)) {
      void loadDetail(sessionId)
    }
  }, { immediate: true })

watch(() => props.sessionHeader, value => {
  if (value === null) {
    detailSequence++
    shareDialogOpen.value = false
    detail.value = null
  } else if (value?.id === props.sessionId) {
    detail.value = value
  }
})

watch(() => props.refreshToken, value => {
  if (value === revision) return
  revision = value
  // Live panes already request the snapshot on members.changed.
  if (props.sessionId && props.sessionHeader === undefined) void loadDetail(props.sessionId)
})

async function loadDetail(sessionId: string) {
  const sequence = ++detailSequence
  try {
    const loaded = await getSession(sessionId, props.userId, props.mainId || undefined, props.authToken)
    if (sequence !== detailSequence) return
    detail.value = sessionHeaderDetail(loaded)
  } catch {
    // The viewer cannot see the session (removed member, 401, network failure) —
    // the header stays title-only; the authoritative gates are server-side.
    if (sequence !== detailSequence) return
    detail.value = null
  }
}

// detail.access is the VIEWER's access (T9). Absent falls back to "owner" — the
// historical default; the server's 403 (session_share_owner_required) is the
// authoritative gate for any stale-payload bypass.
const viewerMode = computed<'owner' | 'participant'>(() => (
  detail.value?.access === 'shared' ? 'participant' : 'owner'
))

// Server payload only (T9 detail: true active non-owner participant row count);
// never a client count.
const participantCount = computed(() => detail.value?.participant_count ?? 0)
const shareControlLabel = computed(() => (
  viewerMode.value === 'owner' && participantCount.value === 0
    ? t('session.share.action')
    : t('session.share.participants_count', { count: participantCount.value })
))

// Best-effort shareability: session_runtime_context attaches execution_location
// through a viewer-scoped binding query, so it is usually absent for
// non-last-speaker viewers. Absent = unknown -> show; a reported desktop /
// remote_sandbox location hides the icon. The authoritative gate is the
// server-side 409 (session_share_no_binding / session_share_not_server).
const canShare = computed(() => {
  if (viewerMode.value !== 'owner') return false
  const location = detail.value?.execution_location
  if (!location) return true
  return location === 'server'
})

const headerTitle = computed(() => detail.value?.title || props.title || '')

// T24 wiring: the dialog's mutations change header-visible data — removed/revoked
// refresh the participant count (a mutation can also bound staleness from an
// out-of-band join through the link), so re-fetch the session detail; left hands
// off to the parent, which clears the pane (the header unmounts with it).
function reloadDetail() {
  if (!props.sessionId) return
  void loadDetail(props.sessionId)
}

function onLeft() {
  const sessionId = props.sessionId
  if (!sessionId) return
  emit('left', sessionId)
}
</script>
