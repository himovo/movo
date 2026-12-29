import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
// Canonicalize JSON keys without serializing a second copy of every attachment.
export function operationDigest(value) {
  const hash = createHash('sha256')
  function add(item) {
    if (Array.isArray(item)) {
      hash.update('[')
      item.forEach(add)
      hash.update(']')
    } else if (item && typeof item === 'object') {
      hash.update('{')
      for (const key of Object.keys(item).sort()) {
        add(key)
        add(item[key])
      }
      hash.update('}')
    } else if (typeof item === 'string') {
      hash.update('s' + item.length + ':').update(item)
    } else hash.update(JSON.stringify(item ?? null) + ',')
  }
  add(value)
  return hash.digest('hex')
}

export function requireState(ok, code, status = 409) {
  if (!ok) throw Object.assign(new Error(code), { steeringCode: code, status })
}

// Append-only operation identities survive replacement. DSH splice events remain
// authoritative if the process died between intent and receipt.
export class Ledger {
  constructor(root, session) {
    this.dir = join(root, 'steering')
    this.path = join(this.dir, digest(session) + '.json')
    this.rows = existsSync(this.path) ? JSON.parse(readFileSync(this.path, 'utf8')) : []
    if (!Array.isArray(this.rows)) throw new Error('Invalid steering ledger')
  }

  commit() {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    const file = this.path + '.' + randomUUID()
    writeFileSync(file, JSON.stringify(this.rows), { flag: 'wx', mode: 0o600, flush: true })
    renameSync(file, this.path)
  }

  prepare(row) {
    this.rows.push(row)
    try { this.commit() } catch (error) { this.rows.pop(); throw error }
  }

  replay(run, request, hash) {
    const row = this.rows.find(r => r.run_id === run && r.request_id === request)
    if (!row) return
    requireState(!hash || row.hash === hash, 'request_id_conflict')
    return row.enterprise_approval_id ? {...receipt(row), enterprise_approval_id:row.enterprise_approval_id} : receipt(row)
  }

  purge(agent, run) {
    const stale = new Set(this.rows.filter(r => !run || r.run_id === run).map(r => r.kernel))
    const inbox = agent.inbox
    for (const entry of [...inbox.nextStep, ...inbox.nextTurn]) {
      if (!stale.has(entry.id)) continue
      console.warn('movo.steering.residual')
      requireState(inbox.remove(entry.id), 'cleanup_failed')
    }
    requireState(![...inbox.nextStep,...inbox.nextTurn].some(m=>stale.has(m.id)), 'cleanup_failed')
  }
}

export function receipt(row) {
  const { steering_id, request_id, run_id, revision, phase, approval_status } = row
  return { steering_id, request_id, run_id, revision, phase: phase || 'unknown', approval_status }
}
