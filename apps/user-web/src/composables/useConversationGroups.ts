import { computed, ref, watch, type Ref } from 'vue'
import type { UserProfile } from '../api/auth'
import type { SessionSummary } from '../api/sessions'
import {
  fetchRemoteConversationGroups,
  saveRemoteConversationGroups,
  type ConversationGroupColor,
} from '../api/conversationGroups'
import { createClientUuid } from '../utils/clientUuid'

export type { ConversationGroupColor }

export const CONVERSATION_GROUP_COLORS: readonly ConversationGroupColor[] = [
  'blue',
  'violet',
  'emerald',
  'amber',
  'rose',
  'slate',
] as const

export type ConversationGroup = {
  id: string
  name: string
  color: ConversationGroupColor
  sessionIds: string[]
}

export type ResolvedConversationGroup = ConversationGroup & {
  items: SessionSummary[]
  totalCount: number
}

const ALLOWED_COLOR_SET = new Set<string>(CONVERSATION_GROUP_COLORS)

export function normalizeConversationGroups(raw: unknown): ConversationGroup[] {
  if (!Array.isArray(raw)) return []
  const seenGroupIds = new Set<string>()
  const claimedSessions = new Set<string>()
  const result: ConversationGroup[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const record = entry as Record<string, unknown>
    const id = typeof record.id === 'string' ? record.id.trim() : ''
    const name = typeof record.name === 'string' ? record.name.trim().slice(0, 80) : ''
    if (!id || !name || seenGroupIds.has(id)) continue
    seenGroupIds.add(id)
    const rawColor = typeof record.color === 'string' ? record.color : 'blue'
    const color: ConversationGroupColor = ALLOWED_COLOR_SET.has(rawColor)
      ? (rawColor as ConversationGroupColor)
      : 'blue'
    const rawSessions = Array.isArray(record.sessionIds)
      ? record.sessionIds
      : Array.isArray(record.session_ids)
        ? record.session_ids
        : []
    const sessionIds: string[] = []
    for (const candidate of rawSessions) {
      const sid = typeof candidate === 'string' ? candidate.trim() : ''
      if (sid && !claimedSessions.has(sid)) {
        claimedSessions.add(sid)
        sessionIds.push(sid)
      }
    }
    result.push({ id, name, color, sessionIds })
  }
  return result
}

export function partitionGroupedConversations(
  ordinarySessions: readonly SessionSummary[],
  groups: readonly ConversationGroup[],
  isPinned: (id: string) => boolean = () => false,
): {
  groups: ResolvedConversationGroup[]
  ungrouped: SessionSummary[]
  groupBySessionId: Map<string, ConversationGroup>
} {
  const groupBySessionId = new Map<string, ConversationGroup>()
  for (const group of groups) {
    for (const sid of group.sessionIds) {
      if (!groupBySessionId.has(sid)) groupBySessionId.set(sid, group)
    }
  }
  const bucketMap = new Map<string, { visible: SessionSummary[]; total: number }>()
  for (const group of groups) {
    bucketMap.set(group.id, { visible: [], total: 0 })
  }
  const ungrouped: SessionSummary[] = []
  for (const session of ordinarySessions) {
    const ownerGroup = groupBySessionId.get(session.id)
    if (ownerGroup) {
      const bucket = bucketMap.get(ownerGroup.id)!
      bucket.total += 1
      if (!isPinned(session.id)) bucket.visible.push(session)
    } else if (!isPinned(session.id)) {
      ungrouped.push(session)
    }
  }
  const resolvedGroups: ResolvedConversationGroup[] = groups.map(group => {
    const bucket = bucketMap.get(group.id) || { visible: [], total: 0 }
    return {
      ...group,
      items: bucket.visible,
      totalCount: bucket.total,
    }
  })
  return { groups: resolvedGroups, ungrouped, groupBySessionId }
}

export function useConversationGroups(options: {
  profile: Ref<UserProfile | null>
  authToken?: Ref<string>
  ordinarySessions: Ref<SessionSummary[]>
  isSessionPinned: (id: string) => boolean
  initialCollapsed?: Record<string, boolean>
}) {
  const groups = ref<ConversationGroup[]>([])
  const collapsedGroups = ref<Record<string, boolean>>(options.initialCollapsed || {})
  const pendingPaneGroupMap = new Map<string, string>()
  let syncTimer: ReturnType<typeof setTimeout> | null = null
  let hydrating = false

  const storageKey = computed(() => {
    const userId = options.profile.value?.userId
    if (userId === undefined || userId === null || userId === '') return 'askai.conversation-groups.guest'
    return `askai.conversation-groups.${String(options.profile.value?.mainId || 'default')}.${String(userId)}`
  })

  function persistLocal(list: ConversationGroup[]) {
    if (typeof localStorage === 'undefined' || !storageKey.value) return
    try {
      localStorage.setItem(storageKey.value, JSON.stringify(list))
    } catch {
      // Ignore quota failures
    }
  }

  function scheduleRemoteSave() {
    const token = options.authToken?.value
    if (!token || hydrating) return
    if (syncTimer) clearTimeout(syncTimer)
    const snapshot = groups.value.map(group => ({
      id: group.id,
      name: group.name,
      color: group.color,
      session_ids: [...group.sessionIds],
    }))
    syncTimer = setTimeout(() => {
      void saveRemoteConversationGroups(snapshot, token)
    }, 350)
  }

  function commitGroups(next: ConversationGroup[]) {
    const normalized = normalizeConversationGroups(next)
    groups.value = normalized
    persistLocal(normalized)
    scheduleRemoteSave()
  }

  watch(
    [storageKey, () => options.authToken?.value || ''],
    async ([key, token], _prev, onCleanup) => {
      let cancelled = false
      onCleanup(() => { cancelled = true })
      hydrating = true
      try {
        let localGroups: ConversationGroup[] = []
        if (typeof localStorage !== 'undefined' && key) {
          try {
            localGroups = normalizeConversationGroups(JSON.parse(localStorage.getItem(key) || '[]'))
          } catch {
            localGroups = []
          }
        }
        groups.value = localGroups
        if (token && options.profile.value?.userId != null) {
          const remote = await fetchRemoteConversationGroups(token)
          if (cancelled || !remote) return
          if (remote.groups.length > 0 || remote.hasUpdated) {
            const normalizedRemote = normalizeConversationGroups(remote.groups)
            groups.value = normalizedRemote
            persistLocal(normalizedRemote)
          } else if (localGroups.length > 0) {
            void saveRemoteConversationGroups(
              localGroups.map(group => ({
                id: group.id,
                name: group.name,
                color: group.color,
                session_ids: [...group.sessionIds],
              })),
              token,
            )
          }
        }
      } finally {
        hydrating = false
      }
    },
    { immediate: true },
  )

  const partitioned = computed(() => partitionGroupedConversations(
    options.ordinarySessions.value,
    groups.value,
    options.isSessionPinned,
  ))

  function nextDefaultColor(): ConversationGroupColor {
    return CONVERSATION_GROUP_COLORS[groups.value.length % CONVERSATION_GROUP_COLORS.length]
  }

  function createConversationGroup(
    rawName: string,
    extra: { color?: ConversationGroupColor; initialSessionId?: string } = {},
  ): ConversationGroup | null {
    const name = rawName.trim().slice(0, 80)
    if (!name) return null
    const id = `grp_${createClientUuid()}`
    const color = extra.color || nextDefaultColor()
    const initialId = extra.initialSessionId?.trim() || ''
    const stripped = initialId
      ? groups.value.map(group => ({
          ...group,
          sessionIds: group.sessionIds.filter(sid => sid !== initialId),
        }))
      : groups.value
    const created: ConversationGroup = {
      id,
      name,
      color,
      sessionIds: initialId ? [initialId] : [],
    }
    collapsedGroups.value = { ...collapsedGroups.value, [id]: false }
    commitGroups([created, ...stripped])
    return created
  }

  function renameConversationGroup(groupId: string, rawName: string): boolean {
    const name = rawName.trim().slice(0, 80)
    if (!name) return false
    commitGroups(groups.value.map(group => (
      group.id === groupId ? { ...group, name } : group
    )))
    return true
  }

  function setConversationGroupColor(groupId: string, color: ConversationGroupColor): void {
    if (!ALLOWED_COLOR_SET.has(color)) return
    commitGroups(groups.value.map(group => (
      group.id === groupId ? { ...group, color } : group
    )))
  }

  function deleteConversationGroup(groupId: string): void {
    const nextCollapsed = { ...collapsedGroups.value }
    delete nextCollapsed[groupId]
    collapsedGroups.value = nextCollapsed
    for (const [paneKey, gid] of pendingPaneGroupMap.entries()) {
      if (gid === groupId) pendingPaneGroupMap.delete(paneKey)
    }
    commitGroups(groups.value.filter(group => group.id !== groupId))
  }

  function assignSessionToGroup(sessionId: string, groupId: string | null): void {
    if (!sessionId) return
    if (groupId) collapsedGroups.value = { ...collapsedGroups.value, [groupId]: false }
    commitGroups(groups.value.map(group => {
      const without = group.sessionIds.filter(sid => sid !== sessionId)
      return group.id === groupId
        ? { ...group, sessionIds: [sessionId, ...without] }
        : { ...group, sessionIds: without }
    }))
  }

  function sessionGroupId(sessionId: string): string | null {
    return partitioned.value.groupBySessionId.get(sessionId)?.id || null
  }

  function conversationGroupExpanded(groupId: string): boolean {
    return !collapsedGroups.value[groupId]
  }

  function toggleConversationGroup(groupId: string): void {
    collapsedGroups.value = {
      ...collapsedGroups.value,
      [groupId]: conversationGroupExpanded(groupId),
    }
  }

  function bindPendingPaneToGroup(paneKey: string, groupId: string): void {
    if (!paneKey || !groupId) return
    pendingPaneGroupMap.set(paneKey, groupId)
  }

  function clearPendingPaneGroup(paneKey: string): void {
    pendingPaneGroupMap.delete(paneKey)
  }

  function resolvePendingPaneGroup(sessionId: string, paneKey?: string): void {
    if (!sessionId) return
    if (paneKey && pendingPaneGroupMap.has(paneKey)) {
      const groupId = pendingPaneGroupMap.get(paneKey)!
      pendingPaneGroupMap.delete(paneKey)
      if (groups.value.some(group => group.id === groupId)) {
        assignSessionToGroup(sessionId, groupId)
      }
    }
  }

  return {
    conversationGroups: computed(() => partitioned.value.groups),
    ungroupedHistoryItems: computed(() => partitioned.value.ungrouped),
    collapsedConversationGroups: collapsedGroups,
    createConversationGroup,
    renameConversationGroup,
    setConversationGroupColor,
    deleteConversationGroup,
    assignSessionToGroup,
    sessionGroupId,
    conversationGroupExpanded,
    toggleConversationGroup,
    bindPendingPaneToGroup,
    clearPendingPaneGroup,
    resolvePendingPaneGroup,
  }
}
