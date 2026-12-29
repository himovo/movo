import { createHash } from 'node:crypto'
import { realpath, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { DshNativeEvent } from '../../../shared/contracts'

/** A tool call ID is scoped to one turn. An explicit replacement can
 * supersede earlier presentations in that turn only, never a later file. */
export function currentPresentations(events: DshNativeEvent[]) {
  const replaced = new Set<string>()
  const result: DshNativeEvent[] = []
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]
    if (event.nativeType === 'turn/start' || event.nativeType === 'turn/end') replaced.clear()
    if (event.nativeType === 'movo/steering' && event.data.phase === 'incorporated' && Array.isArray(event.data.replaces)) {
      for (const id of event.data.replaces) if (typeof id === 'string') replaced.add(id)
    }
    if (event.nativeType !== 'deliverables/presented' || !replaced.has(String(event.data.callId))) result.push(event)
  }
  return result.reverse()
}

// Read from the already-authorized local session. A prepared operation
// cannot replace an output without a matching persisted user/message.
export async function coldReplacements(root: string, session: string) {
  const digest = createHash('sha256').update(JSON.stringify(session)).digest('hex')
  const path = join(root, 'steering', digest + '.json')
  const result = new Map<string, { turn: number; replaces: string[] }>()
  let file: string
  try { file = await realpath(path) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return result
    throw error
  }
  if (file !== path) throw new Error('ARTIFACT_DENIED')
  const rows = JSON.parse(await readFile(file, 'utf8'))
  if (!Array.isArray(rows)) throw new Error('ARTIFACT_DENIED')
  for (const row of rows) {
    if (row?.kernel && Number.isSafeInteger(row.turn) && Array.isArray(row.replaces) && row.replaces.length)
      result.set(row.kernel, { turn: row.turn, replaces: row.replaces })
  }
  return result
}
