import { listDesktopProjects } from '../../api/sessions'
import { listDshWorkspaces } from '../../platform'
import { createUserBoundProjects, type UserBoundProjectOptions } from './projectSnapshotState'

export function useUserBoundProjects(options: UserBoundProjectOptions) {
  return createUserBoundProjects(options, {
    bindings: listDesktopProjects,
    workspaces: () => listDshWorkspaces(),
  })
}
