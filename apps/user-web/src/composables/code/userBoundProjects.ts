import { computed, watch } from 'vue'
import { listDesktopProjects, removeDesktopProject } from '../../api/sessions'
import { desktopProjectSnapshot, listDshWorkspaces, relocateProject } from '../../platform'
import { createUserBoundProjects, type UserBoundProjectOptions } from './projectSnapshotState'

export function useUserBoundProjects(options: UserBoundProjectOptions) {
  const state = createUserBoundProjects(options, {
    snapshot: desktopProjectSnapshot,
    bindings: listDesktopProjects,
    workspaces: listDshWorkspaces,
  })
  watch(() => options.sessions.value.map(item => item.code_project?.workspace_id).filter(Boolean).sort().join(','), () => state.reconcileSessions())
  async function relocate(id: string) {
    const token = options.authToken.value
    const identity = options.identity()
    const binding = state.bindings.value.find(item => item.workspace_id === id && !item.removed)
    if (!binding || !options.canUseCode.value) return
    const row = await relocateProject(id)
    if (row && token === options.authToken.value && identity === options.identity() && options.canUseCode.value) {
      state.add(binding, row)
    }
  }
  const removedWorkspaceIds = computed(() => new Set(state.bindings.value.filter(item => item.removed).map(item => item.workspace_id)))
  async function remove(workspaceId: string): Promise<void> {
    const token = options.authToken.value
    const identity = options.identity()
    await removeDesktopProject(workspaceId, token)
    if (token === options.authToken.value && identity === options.identity()) {
      state.markRemoved(workspaceId)
      void state.refresh()
    }
  }
  return { ...state, relocate, removedWorkspaceIds, remove }
}
