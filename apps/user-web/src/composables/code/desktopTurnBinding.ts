import type { DshCodeSession } from '../../platform/types'

type Project = Pick<DshCodeSession, 'source_workspace_id' | 'dsh_workspace_id' | 'git_branch' | 'worktree'>

/** Mirror the committed binding before the first session-list refresh. */
export function desktopTurnBinding(project?: Project) {
  return {
    executionLocation: 'desktop' as const,
    runtimePresetId: project ? 'code' : 'askai-desktop-native',
    codeProject: project ? {
      workspace_id: project.source_workspace_id || project.dsh_workspace_id,
      git_branch: project.git_branch ?? '',
      worktree: project.worktree,
    } : null,
  }
}
