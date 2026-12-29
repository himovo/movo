import type { DshExecutionEvent } from '../../../shared/contracts'

const strings = (input: unknown) => Array.isArray(input) ? input.filter(value => typeof value === 'string') : []

/** Use the native transition identity across journal renumbering. Never forward
 * raw input bytes, absolute paths or private reference identifiers to history. */
export function projectSteering(common: Omit<DshExecutionEvent, 'payload' | 'type'>,
  data: Record<string, unknown>): DshExecutionEvent | null {
  const { steering_id, phase, revision, native_seq, generation, run_id, request_id } = data
  if (typeof steering_id !== 'string' || !steering_id || typeof phase !== 'string' ||
      typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1 ||
      typeof generation !== 'string' || typeof run_id !== 'string' || generation !== run_id ||
      typeof request_id !== 'string') return null
  const type = phase === 'queued' && revision === 1 ? 'item.started'
    : ['queued', 'claimed', 'unknown'].includes(phase) ? 'item.updated'
    : ['incorporated', 'discarded', 'withdrawn'].includes(phase) ? 'item.completed'
    : phase === 'failed' ? 'item.failed' : null
  if (!type) return null
  const visible = phase !== 'withdrawn'
  const attachments = visible && Array.isArray(data.attachments)
    ? data.attachments.flatMap(item => {
      if (!item || typeof item.filename !== 'string' || /[\\/]/.test(item.filename)) return []
      return [{ filename: item.filename, size: Number(item.size) || 0, content_type: String(item.content_type || '') }]
    }) : []
  const id = ['steer', generation, steering_id, revision, phase, native_seq ?? common.stream_seq].join(':')
  return {
    ...common, id, event_id: id, type, item_kind: 'steering', item_id: 'steer:' + steering_id,
    payload: { steering_id, phase, revision, native_seq, generation, run_id, request_id,
      text: visible && typeof data.text === 'string' ? data.text : '', attachments,
      references: visible ? strings(data.references) : [],
      replaces: visible ? strings(data.replaces) : [],
    },
  }
}
