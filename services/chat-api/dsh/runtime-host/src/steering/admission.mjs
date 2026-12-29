import { requireState } from './ledger.mjs'

const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_.:-]{1,200}$/.test(value)
const labels = values => Array.isArray(values) && values.length <= 100 &&
  values.every(s=>typeof s==='string' && s.length <= 1024)
export function validateInput(method, id, input) {
  requireState(validId(input.request_id) && validId(input.run_id) && validId(input.generation),
    'invalid_identity',400)
  requireState(method==='POST' ? !id : validId(id) && Number.isSafeInteger(input.expected_revision),
    'invalid_revision',400)
  if (method==='DELETE') return
  requireState(typeof input.text==='string' && input.text.length <= 8000 &&
    typeof (input.prompt_suffix ?? '')==='string' && labels(input.references ?? []) &&
    labels(input.replaces ?? []) && (input.text.trim() || input.files?.length || input.prompt_suffix),
  'invalid_content',400)
  if (input.approval_action_id) requireState(validId(input.approval_action_id),'invalid_approval',400)
}

const counted = row => ['queued','claimed','incorporated'].includes(row.phase) && !row.rejected
export function usedBytes(gate, previous) {
  return gate.ledger.rows.reduce((size,row)=>row.run_id===gate.run_id && row.generation===gate.generation &&
    row!==previous && counted(row) ? size + (row.attachments ?? []).reduce((n,f)=>n+f.size,0) : size,gate.used)
}

export function admit(gate, method, id, input) {
  requireState(gate.enabled(input.run_id) && input.generation === gate.generation,'turn_not_running')
  const own = gate.ledger.rows.filter(r=>r.run_id===gate.run_id && r.generation===gate.generation)
  const previous = id && own.findLast(r=>r.steering_id===id)
  if (method!=='POST') {
    requireState(previous && previous.revision===input.expected_revision, 'revision_conflict')
    requireState(previous.phase==='queued' && gate.agent.inbox.nextStep.some(m=>m.id===previous.kernel),
      'steering_already_claimed')
  } else {
    requireState(own.filter(r=>r.method==='POST').length < 50, 'turn_limit',429)
    requireState(own.filter(r=>r.phase==='queued').length < 10, 'queue_full',429)
  }
  if (method !== 'DELETE') {
    requireState(own.filter(r=>r.time>Date.now()-5000).length < 5, 'rate_limit',429)
    requireState(own.reduce((n,r)=>n+(r!==previous && counted(r) ? r.text.length : 0),0)+input.text.length<=32000,'turn_text_limit',413)
  }
  return previous
}
