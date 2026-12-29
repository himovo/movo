import { incorporate, clearScope } from './tool-scope.mjs'
import { releasePublication } from './publication.mjs'
import { authorizeClaim } from './claim.mjs'
import { randomUUID } from 'node:crypto'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { operationDigest, Ledger, receipt, requireState } from './ledger.mjs'
import { SteeringProjection } from './projection.mjs'
import { prepareResources } from './resources.mjs'
import { admit, usedBytes, validateInput } from './admission.mjs'

function warn(error) { console.error('MOVO steering reconciliation required', error.code || error.name) }

export class SteeringGate {
  staged = new Map()
  state = 'closed'
  tail = Promise.resolve()

  constructor(root, agent, journal, busy) {
    this.agent = agent
    this.journal = journal
    this.busy = busy
    this.ledger = new Ledger(root, agent.id)
    this.projection = new SteeringProjection(this.ledger.rows)
    this.syncInbox()
  }

  syncInbox() {
    const {nextStep,nextTurn} = this.agent.inbox
    this.projection.queues = {
      'next-step':nextStep.map(m=>m.id), 'next-turn':nextTurn.map(m=>m.id),
    }
  }

  prepare(prompt, binding) {
    requireState(['closed','quarantined'].includes(this.state) && this.agent.status==='idle','turn_busy')
    try {
      this.ledger.purge(this.agent)
      this.syncInbox()
    } catch (error) {
      this.state = 'quarantined'
      warn(error)
      requireState(false,'steering_cleanup_required',503)
    }
    if (this.state === 'quarantined') {
      try { this.ledger.commit() }
      catch (error) {
        warn(error)
        // A verified clean Inbox can safely accept an ordinary prompt.
        this.disabled = true
      }
      this.state = 'closed'
    }
    if (this.disabled) binding = undefined
    this.restored = false
    this.snapshot = undefined
    if (!binding) {
      this.run_id = this.generation = this.prompt = undefined
      return
    }
    this.state = 'pending'
    this.prompt = prompt.id
    this.run_id = binding.run_id
    this.generation = binding.generation
    this.used = Number(binding.initial_bytes || 0)
  }

  enabled(id) {
    return !!id && this.run_id===id && this.state==='open' && this.agent.status==='running' && !this.busy()
  }

  stop() {
    if (this.state !== 'closed') this.state = 'stopping'
  }

  async beforeStep(payload, next) {
    if (!this.staged.size) return next()
    const decision = await next()
    if (decision.kind !== 'enter') return decision
    const messages = []
    let rejected = false
    for (const message of decision.messages) {
      const resource = this.staged.get(message.id)
      if (resource) {
        try {
          const allowed = await resource.authorize(payload.signal)
          if (!allowed || this.turn !== payload.turn || this.state !== 'open') {
            rejected = true
            this.failClaim(message.id)
            continue
          }
          resource.handle = allowed.resource_handle
          await resource.publish(payload.signal)
          if (this.state !== 'open') {
            rejected = true
            await resource.release()
            continue
          }
          payload.signal.throwIfAborted()
        } catch (error) {
          payload.signal.throwIfAborted()
          rejected = true
          warn(error)
          this.failClaim(message.id)
          await resource.release().catch(warn)
          continue
        }
      }
      messages.push(message)
    }
    if (rejected && messages.every(m=>m.source?.kind==='runtime-context')) {
      return { ...decision, messages:[] }
    }
    return { ...decision, messages }
  }

  failClaim(id) {
    const row = this.projection.active.get(id)
    if (!row) return
    row.rejected = true
    this.ledger.commit()
    this.staged.delete(id)
  }

  observe(event) {
    const {data,type} = event
    if (type==='turn/start' && this.state==='open') {
      this.stop()
      console.error('movo.steering.unexpected_turn')
    }
    if (type==='turn/start' && this.state==='pending' && Number.isInteger(data.turn)) {
      this.turn = data.turn
      this.state = 'starting'
    }
    if (type==='agent/inbox/spliced' && this.state==='starting' &&
        data.target==='next-turn' && data.removedCount && !data.outcome) {
      this.state = this.projection.queues['next-turn'][data.start]===this.prompt ? 'open' : 'stopping'
    }
    const ending = type==='turn/end'
    if (ending) this.state='closed'
    for (const item of this.projection.fold(event)) {
      this.journal.append(this.agent.id,item.type,item.data,item.seq)
    }
    if (type==='user/message' && this.staged.has(data.id)) {
      incorporate(this.agent,this.staged.get(data.id))
      this.staged.delete(data.id)
      delete this.projection.byKernel.get(data.id).publication
    }
    if (ending) {
      clearScope(this.agent)
      const run = this.run_id
      for (const resource of this.staged.values()) resource.release().catch(warn)
      this.staged.clear()
      if (!this.ledger.rows.some(r=>r.run_id===run)) return
      queueMicrotask(()=>{
        try {
          this.ledger.purge(this.agent,run)
          this.ledger.commit()
        } catch (err) {
          this.state='quarantined'
          warn(err)
        }
      })
    }
  }

  async restore() {
    // A prepared DELETE is not an observed withdrawal if its target is still present.
    const pending = new Set([...this.agent.inbox.nextStep,...this.agent.inbox.nextTurn].map(m=>m.id))
    for (const row of this.ledger.rows) {
      if (row.method === 'DELETE' && pending.has(row.previous)) row.unconfirmed = true
    }
    this.ledger.commit()
    this.ledger.purge(this.agent)
    const events = await this.agent.session.readEvents()
    for (const row of this.ledger.rows) row.phase = 'unknown'
    this.projection = new SteeringProjection(this.ledger.rows)
    const expanded = events.flatMap(event => [...this.projection.fold(event), event])
    for (const row of this.ledger.rows) {
      if (row.publication && row.phase !== 'incorporated') {
        await releasePublication(this.agent.session.header.cwd,row.publication)
        delete row.publication
      }
    }
    this.ledger.commit()
    const unresolved = this.ledger.rows.filter(row=>row.phase==='unknown').length
    if (unresolved) console.warn('movo.steering.unresolved',unresolved)
    this.restored = true
    return expanded
  }

  request(method,id,input,options) {
    if (method==='GET') {
      if (input.request_id) {
        const result = this.ledger.replay(input.run_id,input.request_id)
        requireState(result,'request_not_found',404)
        return result
      }
      return { enabled:this.enabled(input.run_id) }
    }
    const task = this.tail.then(()=>this.mutate(method,id,input,options))
    this.tail = task.catch(()=>{})
    return task
  }

  async mutate(method,id,input,{ctx,vision,approvals,credential}) {
    validateInput(method,id,input)
    const hash = operationDigest([method,id,input])
    const prior = this.ledger.replay(input.run_id,input.request_id,hash)
    if (prior) {
      console.info('movo.steering.duplicate',prior.phase)
      return prior
    }
    const priorVersion = admit(this,method,id,input)
    const deleting = method==='DELETE'
    const resource = deleting ? null : await prepareResources(ctx,this.agent,input,vision,usedBytes(this,priorVersion))
    const previous = admit(this,method,id,input)
    if (!deleting && input.approval_action_id) {
      requireState(approvals.list(this.agent.id).some(a=>a.approvalId===input.approval_action_id),
        'approval_not_pending')
    }
    const message = resource && createUserMessage({ content:resource.content, source:{kind:'user'} })
    const row = {
      run_id:this.run_id, generation:this.generation, turn:this.turn,
      enterprise_approval_id:input.enterprise_approval_id,
      request_id:input.request_id, method, hash, time:Date.now(),
      steering_id:id || input.planned_id || randomUUID(), revision:(previous?.revision ?? 0)+1,
      publication:resource?.record, kernel:message?.id, previous:previous?.kernel, phase:'unknown',
      text:deleting ? '' : input.text, attachments:resource?.attachments ?? [],
      references:input.references ?? [], replaces:input.replaces ?? [],
    }
    this.ledger.prepare(row)
    this.projection.register(row)
    if (resource) {
      const check = {steering_id:row.steering_id,revision:row.revision,text:input.text,claim_references:input.claim_references,size:resource.size,
        uploads:(input.files ?? []).flatMap((f,i)=>f.object_path ?
          [{...resource.attachments[i],object_path:f.object_path}] : [])}
      resource.authorize = signal=>authorizeClaim(credential?.(),this.agent,row.run_id,check,signal)
      this.staged.set(message.id,resource)
    }
    try {
      const {inbox} = this.agent
      if (deleting) requireState(inbox.remove(previous.kernel),'steering_already_claimed')
      else if (previous) requireState(inbox.replace(previous.kernel,message),'steering_already_claimed')
      else this.agent.inject(message)
    } catch (error) {
      if (row.phase==='unknown') this.staged.delete(row.kernel)
      throw error
    }
    if (previous) this.staged.delete(previous.kernel)
    if (!deleting && input.approval_action_id) {
      try {
        approvals.decide(this.agent.id,input.approval_action_id,'rejected','once')
        row.approval_status='rejected'
      } catch { row.approval_status='conflict' }
    }
    this.ledger.commit()
    return receipt(row)
  }
}
