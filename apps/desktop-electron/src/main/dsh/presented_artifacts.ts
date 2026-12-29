import { currentPresentations } from './steering/deliveries'
import { basename } from 'node:path'
import type { DshNativeEvent } from '../../shared/contracts'

export function presentedArtifacts(sessionId: string, event: DshNativeEvent): Record<string, unknown>[] {
  if (event.nativeType !== 'deliverables/presented') return []
  const files = Array.isArray(event.data.files) ? event.data.files : []
  return files.flatMap((file, index) => {
    if (!file || typeof file !== 'object' || typeof file.path !== 'string' || !file.path) return []
    const ref = Number.isSafeInteger(event.nativeSeq) ? `v2:${event.nativeSeq}:${index}` : `${event.cursor}:${index}`
    return [{
      id: `local:${sessionId}:${ref}`,
      local_session_id: sessionId,
      local_artifact_id: ref,
      filename: basename(file.path),
      title: typeof file.description === 'string' && file.description.trim() ? file.description.trim() : basename(file.path),
      lifecycle: 'final', visibility: 'user',
    }]
  })
}

export function presentedPath(events: DshNativeEvent[], artifactId: string, filename?: string): string {
  const match = /^(v2:)?(\d+):(\d+)$/.exec(artifactId)
  if (!match) throw new Error('Invalid presented artifact reference')
  const [, stable, sequence, slot] = match
  const paths = new Set<string>()
  for (const event of currentPresentations(events)) {
    if (event.nativeType !== 'deliverables/presented') continue
    if (stable && event.nativeSeq !== Number(sequence)) continue
    // An old live cursor cannot disambiguate a replayed journal.
    if (!stable && !filename && event.cursor !== Number(sequence)) continue
    const file = Array.isArray(event.data.files) ? event.data.files[Number(slot)] : undefined
    if (typeof file?.path !== 'string' || !file.path) continue
    if (!filename || basename(file.path) === filename) paths.add(file.path)
  }
  if (paths.size > 1) throw new Error('ARTIFACT_AMBIGUOUS')
  const [path] = paths
  if (!path) throw new Error('Presented artifact is unavailable in this session')
  return path
}
