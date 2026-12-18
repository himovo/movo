import type { DshTaskChangeSet } from '../../platform/types'

type Row = { role: string; message_id?: string; _codeChanges?: DshTaskChangeSet }

export function restoreTaskChanges(messages: Row[], sessionId: string, changes: DshTaskChangeSet[]) {
  const byId = new Map(changes.filter(change => change.session_id === sessionId && change.files.length)
    .map(change => [change.task_id, change]))
  for (const row of messages) {
    if (row.role !== 'assistant' || !row.message_id) continue
    const change = byId.get(row.message_id)
    if (change && !row._codeChanges?.undone) row._codeChanges = change
  }
}

export function preserveTaskChanges(previous: Row[], next: Row[]) {
  const changes = previous.flatMap(row =>
    row.role === 'assistant' && row._codeChanges && row._codeChanges.task_id === row.message_id ? [row._codeChanges] : [])
  if (changes.length) restoreTaskChanges(next, changes[0].session_id, changes)
}
