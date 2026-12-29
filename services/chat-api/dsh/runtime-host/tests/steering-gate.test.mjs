import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile, writeFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { SteeringGate } from '../src/steering/gate.mjs'
import { operationDigest } from '../src/steering/ledger.mjs'
import { admit } from '../src/steering/admission.mjs'
import { prepareResources, byteLimit } from '../src/steering/resources.mjs'

const binding = {run_id:'r', generation:'g'}
const command = {...binding, request_id:'req',text:'new'}
const insert = (id,target='next-step')=>({type:'agent/inbox/spliced',
  data:{target,start:0,removedCount:0,inserted:[{id}]}})
const remove = (outcome)=>({type:'agent/inbox/spliced',
  data:{target:'next-step',start:0,removedCount:1,inserted:[],outcome}})
async function setup(t) {
  const cwd = await mkdtemp(join(tmpdir(),'steering-gate-'))
  t.after(()=>rm(cwd,{recursive:true,force:true}))
  const events = []
  const inbox = {nextTurn:[],nextStep:[],remove(id){
    const index = this.nextStep.findIndex(m=>m.id===id)
    if (index < 0) return false
    this.nextStep.splice(index,1)
    events.push(remove('canceled'))
    return true
  }}
  const agent = {id:'session',session:{header:{cwd},readEvents:async()=>events},inbox,status:'running'}
  const gate = new SteeringGate(cwd,agent,{append(){}},()=>false)
  Object.assign(gate,binding,{state:'open',turn:1,used:0})
  agent.inject = message=>{
    inbox.nextStep.push(message)
    gate.observe(insert(message.id))
  }
  return {gate,agent,events,cwd}
}

test('interrupted intent, splice without receipt and interrupted withdrawal reconcile independently',async t=>{
  const {gate,events,agent,cwd} = await setup(t)
  const row = {...command,kernel:'k',method:'POST',steering_id:'s',revision:1}
  gate.ledger.prepare({...row,request_id:'prepare',kernel:'absent'})
  gate.ledger.prepare({...row})
  gate.ledger.prepare({...row,method:'DELETE',revision:2,kernel:undefined,previous:'k',request_id:'delete'})
  events.push(insert('k'))
  agent.inbox.nextStep.push({id:'k'},{id:'unrelated'})
  const reload = new SteeringGate(cwd,agent,{},()=>false)
  await reload.restore()
  assert.deepEqual(reload.ledger.rows.map(r=>r.phase),['unknown','discarded','unknown'])
  assert.deepEqual(agent.inbox.nextStep,[{id:'unrelated'}])
  events.splice(1,1,remove(),{type:'user/message',data:{id:'k'}})
  await reload.restore()
  assert.equal(reload.ledger.replay('r','req').phase,'incorporated')
})

test('interrupted native claim returned after turn end cannot re-queue',async t=>{
  const {gate,events} = await setup(t)
  gate.ledger.prepare({...command,kernel:'k',method:'POST'})
  events.push(insert('k'),remove(),{type:'turn/end'},insert('k','next-turn'))
  const replay = await gate.restore()
  assert.deepEqual(replay.filter(e=>e.type==='movo/steering').map(e=>e.data.phase),
    ['queued','claimed','discarded'])
})

test('cancellation during vision admission closes the gate before injection',async t=>{
  const {gate,agent} = await setup(t)
  const files = [{filename:'a.png',data:'iVBORw0KGgo=',content_type:'image/png'}]
  const ctx = {get:()=>({admitPromptContent:async parts=>{gate.stop();return parts}})}
  await assert.rejects(gate.request('POST',undefined,{...command,files},{vision:true,ctx}),/turn_not_running/)
  assert.equal(agent.inbox.nextStep.length,0)
  assert.equal(gate.ledger.rows.length,0)
})

test('single approval race returns independent outcome without duplicate injection',async t=>{
  const {gate,agent} = await setup(t)
  const input = {...command,approval_action_id:'one'}
  let calls = 0
  const approvals = {list:()=>[{approvalId:'one'},{approvalId:'other'}],decide(session,id){
    calls++
    assert.equal(id,'one')
    throw Error('already decided')
  }}
  const req = ()=>gate.request('POST',undefined,input,{approvals})
  const first = await req()
  assert.equal(first.phase,'queued')
  assert.equal(first.approval_status,'conflict')
  assert.deepEqual(await req(),first)
  assert.equal(calls,1)
  assert.equal(agent.inbox.nextStep.length,1)
})

test('original bytes, queue, cumulative limit, burst and canonical retry hash',async t=>{
  const {gate,agent} = await setup(t)
  const files = [{filename:'a',data:'YQ=='}]
  await assert.rejects(prepareResources(null,agent,{files},false,byteLimit),/turn_size_limit/)
  await assert.rejects(prepareResources(null,agent,{files:Array(21).fill(files[0])},false,0),/too_many_files/)
  assert.equal(operationDigest({files,text:'a'}),operationDigest({text:'a',files}))
  for (const [count,phase,time,code] of [[5,'queued',Date.now(),/rate_limit/],
    [10,'queued',0,/queue_full/],[50,'withdrawn',0,/turn_limit/]]) {
    gate.ledger.rows = Array(count).fill({...command,method:'POST',phase,time})
    assert.throws(()=>admit(gate,'POST',undefined,command),code)
  }
})

test('crash after publication removes uncommitted bytes but preserves user changes',async t=>{
  const {gate,agent,cwd} = await setup(t)
  const files = ['a','b'].map(filename=>({filename,data:'YQ=='}))
  const resource = await prepareResources(null,agent,{...command,files},false,0)
  gate.ledger.prepare({...command,method:'POST',publication:resource.record})
  await resource.publish(new AbortController().signal)
  const folder = join(cwd,resource.record.folder)
  await writeFile(join(folder,'user'),'added')
  await gate.restore()
  assert.deepEqual(await readdir(folder),['user'])
  assert.equal(await readFile(join(folder,'user'),'utf8'),'added')
})

test('tool scope follows the committed native message and expires on end',async t=>{
  const {toolScope} = await import('../src/steering/tool-scope.mjs')
  const {gate,agent} = await setup(t)
  await gate.request('POST',undefined,command,{})
  const [msg] = agent.inbox.nextStep
  gate.staged.get(msg.id).authorize = async()=>({resource_handle:'authorized'})
  gate.observe(remove())
  agent.inbox.nextStep = []
  await gate.beforeStep({turn:1,signal:new AbortController().signal},async()=>({kind:'enter',messages:[msg]}))
  assert.deepEqual(toolScope(agent),{})
  gate.observe({type:'user/message',data:{id:msg.id}})
  assert.deepEqual(toolScope(agent),{steeringHandles:['authorized']})
  gate.observe({type:'turn/end',data:{turn:1}})
  assert.deepEqual(toolScope(agent),{})
})

test('only rejected guidance suppresses an orphan reminder, preserving native messages',async t=>{
  const {gate} = await setup(t)
  const reminder = {source:{kind:'runtime-context'}}
  const native = {id:'other',source:{kind:'user'}}
  for (const keep of [[],[native]]) {
    gate.staged.set('bad',{authorize:async()=>false})
    const result = await gate.beforeStep({turn:1,signal:new AbortController().signal},
      async()=>({kind:'enter',messages:[{id:'bad'},...keep,reminder]}))
    assert.deepEqual(result.messages,keep.length ? [native,reminder] : [])
  }
})

test('quarantine recovers only after targeted cleanup and realigns the inbox',async t=>{
  const {gate,agent} = await setup(t)
  gate.state='quarantined'
  agent.status='idle'
  gate.ledger.rows.push({kernel:'stale'})
  agent.inbox.nextStep.push({id:'stale'},{id:'other'})
  agent.inbox.nextTurn.push({id:'existing'})
  const remove = agent.inbox.remove
  agent.inbox.remove=()=>false
  assert.throws(()=>gate.prepare({}),/steering_cleanup_required/)
  agent.inbox.remove=remove
  gate.prepare({id:'plain'})
  assert.equal(gate.state,'closed')
  assert.deepEqual(gate.projection.queues,{'next-step':['other'],'next-turn':['existing']})
})

test('reference-only uploads release queued quotas on edit and withdrawal',async t=>{
  const {gate,agent,cwd} = await setup(t)
  gate.used = byteLimit - 10
  const files = [{object_path:'u/key',filename:'a',local_path:'/job/home/a',size:10}]
  const data = {...command,files,text:'a'.repeat(8000)}
  const first = await gate.request('POST',undefined,data,{})
  agent.inbox.replace = (id,m)=>{
    agent.inbox.nextStep[0] = m
    const event = remove('canceled')
    event.data.inserted = [m]
    gate.observe(event)
    return true
  }
  for (let i=1;i<=4;i++) {
    await gate.request('PATCH',first.steering_id,{...data,expected_revision:i,request_id:'p'+i},{})
  }
  agent.inbox.remove = ()=>{
    agent.inbox.nextStep = []
    gate.observe(remove('canceled'))
    return true
  }
  await gate.request('DELETE',first.steering_id,{...command,expected_revision:5,request_id:'d'},{})
  for (const row of gate.ledger.rows) row.time=0
  await gate.request('POST',undefined,{...data,request_id:'new'},{})
  const resource = [...gate.staged.values()][0]
  await resource.publish(new AbortController().signal)
  assert.match(resource.content[0].text,/\/job\/home\/a/)
  assert.deepEqual(await readdir(cwd),['steering'])
})
