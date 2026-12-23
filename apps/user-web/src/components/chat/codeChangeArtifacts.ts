import type { ArtifactItem } from '../../features/execution-v3/domain/delivery'
import type { DshTaskChangeSet } from '../../platform/types'

export function withoutCodeChangeArtifacts(
  artifacts: ArtifactItem[],
  changes: DshTaskChangeSet | undefined,
): ArtifactItem[] {
  const changedPaths = new Set(changes?.files.map(file => file.path.replace(/^\.\//, '')))
  return artifacts.filter(item => {
    // Code deliveries belong to the change card, including while history is restoring.
    if (item.local_artifact_id && item.local_session_id &&
        (item.local_session_id.startsWith('dsh-code-') || item.local_session_id === changes?.session_id)) return false
    if (!changes || changes.undone) return true
    const path = (item.relative_path || item.filename || '').replace(/^\.\//, '')
    return !path || !changedPaths.has(path)
  })
}
