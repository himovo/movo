import { ref, type Ref } from 'vue'
import type { DesktopProject, SessionSummary } from '../../api/sessions'
import type { DshWorkspace } from '../../platform/types'
import { reconcileUserBoundProjects } from './projectAuthorization'

export interface UserBoundProjectOptions {
  authToken: Ref<string>
  canUseCode: Ref<boolean>
  localWorkspacePicker: boolean
  identity: () => string
  sessions: Ref<SessionSummary[]>
  fallbackTitle: (workspaceId: string) => string
}

async function withProjectLoadTimeout<T>(operation: Promise<T>, timeoutMs: number): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      operation,
      new Promise<T>((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error('project list timed out')), timeoutMs)
      }),
    ])
  } finally {
    if (timeoutId) clearTimeout(timeoutId)
  }
}

/** Owns the account boundary for desktop projects and rejects stale responses. */
export function createUserBoundProjects(options: UserBoundProjectOptions, sources: {
  bindings: (token: string) => Promise<DesktopProject[]>
  workspaces: () => Promise<DshWorkspace[]>
  timeoutMs?: number
}) {
  const bindings = ref<DesktopProject[]>([])
  const workspaces = ref<DshWorkspace[]>([])
  const titles = ref<Record<string, string>>({})
  const loading = ref(false)
  const loadedIdentity = ref('')
  let refreshEpoch = 0
  let inFlightIdentity = ''

  function clear(): void {
    refreshEpoch += 1
    inFlightIdentity = ''
    loadedIdentity.value = ''
    bindings.value = []
    workspaces.value = []
    titles.value = {}
    loading.value = false
  }

  function add(binding: DesktopProject, workspace: DshWorkspace): void {
    bindings.value = [binding, ...bindings.value.filter(item => item.workspace_id !== binding.workspace_id)]
    workspaces.value = [workspace, ...workspaces.value.filter(item => item.workspace_id !== workspace.workspace_id)]
    titles.value = { ...titles.value, [workspace.workspace_id]: workspace.title }
  }

  async function refresh(): Promise<void> {
    if (!options.canUseCode.value || !options.localWorkspacePicker) return
    const identity = options.identity()
    const token = options.authToken.value
    if (!identity || !token) return
    const requestIdentity = `${identity}:${token}`
    if (loading.value && inFlightIdentity === requestIdentity) return
    if (loadedIdentity.value !== identity) {
      clear()
      loadedIdentity.value = identity
    }
    const activeEpoch = ++refreshEpoch
    inFlightIdentity = requestIdentity
    loading.value = true
    let localWorkspaces = workspaces.value.filter(workspace => Boolean(workspace.path))
    const current = () => activeEpoch === refreshEpoch && identity === options.identity()
      && token === options.authToken.value
    const publish = () => {
      if (!current()) return
      workspaces.value = reconcileUserBoundProjects(
        bindings.value, localWorkspaces, options.sessions.value, options.fallbackTitle,
      )
      titles.value = Object.fromEntries(workspaces.value.map(workspace => [workspace.workspace_id, workspace.title]))
    }
    // Both sources start together. A slow Runtime must not discard its eventual
    // result; the epoch and account checks still reject obsolete responses.
    const bindingRead = Promise.resolve().then(() => sources.bindings(token)).then(value => {
      if (!current()) return
      bindings.value = value
      publish()
    })
    const workspaceRead = Promise.resolve().then(() => sources.workspaces()).then(value => {
      if (!current()) return
      localWorkspaces = value
      publish()
    })
    try {
      await Promise.allSettled([bindingRead, workspaceRead].map(operation =>
        withProjectLoadTimeout(operation, sources.timeoutMs ?? 15000)))
    } finally {
      if (current()) {
        loading.value = false
        inFlightIdentity = ''
      }
    }
  }

  return { bindings, workspaces, titles, loading, identity: options.identity, clear, add, refresh }
}
