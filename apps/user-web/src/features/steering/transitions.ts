import type { ExecutionItemV3, ExecutionStateV3 } from '../execution-v3/domain/model'
import type { ExecutionEventV3 } from '../execution-v3/domain/protocol'

// Journal cursors may change across a restart. Order edits by their logical
// revision, then native sequence; never resurrect a withdrawn command.
export function acceptsTransition(previous: ExecutionItemV3, next: ExecutionEventV3) {
  if (previous.kind !== 'steering' || next.item_kind !== 'steering') return false
  if (['completed', 'failed'].includes(previous.status)) return false
  const a = previous.payload
  const b = next.payload
  if (a.run_id && b.run_id && a.run_id !== b.run_id) return false
  if (b.revision !== a.revision) return b.revision > a.revision
  if (a.phase === 'claimed' && b.phase === 'queued') return false
  if (a.phase === 'unknown' && b.phase !== 'unknown') return true
  if (a.phase === b.phase) return false
  if (a.native_seq && b.native_seq) return b.native_seq > a.native_seq
  return previous.revision < next.revision
}

export function replaceOutputs(state: ExecutionStateV3, payload: Record<string, any>) {
  if (payload.phase !== 'incorporated' || !Array.isArray(payload.replaces) || !payload.replaces.length) return
  const calls = new Set<string>(payload.replaces)
  const removed = new Set<string>()
  for (const item of Object.values(state.items)) {
    if (!calls.has(item.payload.callId || item.id)) continue
    if (item.kind === 'artifact') removed.add(item.id)
    if (item.kind === 'tool') {
      for (const file of item.payload.artifacts || []) {
        if (file.id) removed.add(file.id)
        if (file.object_path) removed.add(file.object_path)
      }
    }
  }
  state.artifacts = state.artifacts.filter(a => !removed.has(a.id) && !removed.has(a.object_path || ''))
}

export function outputOptions(items: ExecutionItemV3[]) {
  const outputs = new Map<string, string>()
  const removed = new Set<string>()
  for (const { id, kind, status, payload } of items) {
    if (status !== 'completed') continue
    if (kind === 'steering' && payload.phase === 'incorporated') {
      for (const call of payload.replaces || []) removed.add(call)
    }
    if (kind === 'artifact' && payload.callId) {
      outputs.set(payload.callId, payload.filename || payload.title || '')
    } else if (kind === 'tool' && (payload.artifacts?.length || payload.name === 'present' ||
        payload.delivery_mode === 'authoritative_markdown')) {
      outputs.set(payload.callId || id, payload.artifacts?.map((a: any) => a.filename || a.title).join(', ') ||
        payload.display_name || payload.name || '')
    }
  }
  return [...outputs].filter(([id]) => !removed.has(id)).map(([id, label]) => ({ id, label }))
}
