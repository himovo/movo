import { SteeringGate } from './gate.mjs'
import { requireState } from './ledger.mjs'
import { readJson, sendJson } from '../http-utils.mjs'

export class SteeringService {
  gates = new Map()

  constructor(root,ctx,journal,busy) {
    this.create = agent=>{
      const gate = new SteeringGate(root,agent,journal,()=>busy(agent.id))
      this.gates.set(agent.id,gate)
      return gate
    }
    ctx.on('agent/pre-step',(payload,next)=>{
      const gate = this.gates.get(payload.agent.id)
      return gate?.agent===payload.agent ? gate.beforeStep(payload,next) : next()
    },{global:true})
  }

  async resume(agent,fallback) {
    const gate = this.create(agent)
    if (gate.ledger.rows.length) return gate.restore()
    this.gates.delete(agent.id)
    return fallback
  }

  dispatch(agent, message, binding) {
    let gate = this.gates.get(agent.id)
    if (!gate && binding) gate = this.create(agent)
    if (!binding && gate?.state!=='closed' && gate?.state!=='quarantined') return agent.followup(message)
    gate?.prepare(message,binding)
    try { agent.followup(message) }
    catch (err) {
      if (gate) gate.state='closed'
      throw err
    }
  }

  async route(request,response,sessionId,id,query,options) {
    try {
      const method = request.method
      requireState(['POST','GET','PATCH','DELETE'].includes(method),'invalid_method',405)
      const gate = this.gates.get(sessionId)
      if (!gate && method==='GET' && !query.get('request_id')) return sendJson(response,200,{enabled:false})
      requireState(gate,'turn_not_running')
      const input = method==='GET' ? Object.fromEntries(query) : await readJson(request)
      const result = await gate.request(method,id,input,options)
      return sendJson(response,method==='POST'?202:200,result)
    } catch (error) {
      const code = error.steeringCode ?? 'steering_unavailable'
      if (!error.steeringCode) console.error('MOVO steering operation failed', error.name)
      return sendJson(response,error.steeringCode ? error.status : 503,{error:{code,message:code}})
    }
  }
}
