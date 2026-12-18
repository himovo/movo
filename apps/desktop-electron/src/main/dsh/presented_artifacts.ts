import { basename } from 'node:path'
import type { DshNativeEvent } from '../../shared/contracts'

export function presentedArtifacts(sessionId: string, event: DshNativeEvent): Record<string, unknown>[] {
  if (event.nativeType !== 'deliverables/presented') return []
  const files = Array.isArray(event.data.files) ? event.data.files : []
  return files.flatMap((file, index) => {
    if (!file || typeof file !== 'object' || typeof file.path !== 'string' || !file.path) return []
    return [{
      id: `local:${sessionId}:${event.cursor}:${index}`,
      local_session_id: sessionId,
      local_artifact_id: `${event.cursor}:${index}`,
      filename: basename(file.path),
      title: typeof file.description === 'string' && file.description.trim() ? file.description.trim() : basename(file.path),
      lifecycle: 'final', visibility: 'user',
    }]
  })
}

export function presentedPath(event: DshNativeEvent, artifactId: string): string | null {
  const [cursor, index] = artifactId.split(':').map(Number)
  if (event.nativeType !== 'deliverables/presented' || event.cursor !== cursor || !Number.isSafeInteger(index) || index < 0) return null
  const file = Array.isArray(event.data.files) ? event.data.files[index] : undefined
  return file && typeof file.path === 'string' ? file.path : null
}
