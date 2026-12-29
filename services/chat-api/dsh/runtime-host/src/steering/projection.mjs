import { receipt } from './ledger.mjs'

export const terminal = phase => ['withdrawn', 'discarded', 'incorporated', 'failed'].includes(phase)

function transition(row, phase, event) {
  row.phase = phase
  const visible = phase !== 'withdrawn'
  return { type: 'movo/steering', seq: event.seq, data: {
    ...receipt(row), generation: row.generation, native_seq: event.seq,
    text: visible ? row.text : '', attachments: visible ? row.attachments : [],
    references: visible ? row.references : [], replaces: visible ? row.replaces : [],
  } }
}

// Fold exactly the same persisted splices live and on cold replay. Claim
// removes from the head without outcome=canceled, unlike replace/remove.
export class SteeringProjection {
  constructor(rows) {
    this.byKernel = new Map()
    this.deletions = new Map()
    this.seen = new Set()
    rows.forEach(row => this.register(row))
    this.active = new Map()
    this.queues = { 'next-step': [], 'next-turn': [] }
  }

  register(row) {
    if (row.method === 'DELETE') {
      if (!row.unconfirmed) this.deletions.set(row.previous, row)
    }
    else this.byKernel.set(row.kernel, row)
  }

  fold(event) {
    const { type, data } = event
    const out = []
    if (type === 'agent/inbox/spliced') {
      const queue = this.queues[data.target]
      const added = data.inserted.map(m => m.id)
      const removed = queue.splice(data.start, data.removedCount ?? 0, ...added)
      for (const id of removed) {
        const row = this.active.get(id)
        if (!row) continue
        if (data.outcome !== 'canceled') {
          out.push(transition(row, 'claimed', event))
          continue
        }
        this.active.delete(id)
        const replacement = added.some(key => this.byKernel.get(key)?.previous === id)
        if (replacement) { row.phase = 'superseded'; continue }
        const deletion = this.deletions.get(id)
        if (deletion) row.phase = 'withdrawn'
        out.push(transition(deletion || row, deletion ? 'withdrawn' : 'discarded', event))
      }
      for (const id of added) {
        const row = this.byKernel.get(id)
        if (!row || this.seen.has(id)) continue
        this.seen.add(id)
        this.active.set(id, row)
        out.push(transition(row, 'queued', event))
      }
    } else if (type === 'user/message') {
      const row = this.active.get(data.id)
      if (row) {
        out.push(transition(row, 'incorporated', event))
        this.active.delete(data.id)
      }
    } else if (type === 'turn/end') {
      for (const row of this.active.values()) out.push(transition(row, row.rejected ? 'failed' : 'discarded', event))
      this.active.clear()
    }
    return out
  }
}
