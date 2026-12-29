import { saveDraft, takeDraft } from '../src/features/steering/draftCache'
import assert from 'node:assert/strict'
import { createExecutionStoreV3 } from '../src/features/execution-v3/stores/executionStore'
import { draftKey, editable, retryInput } from '../src/features/steering/contract'
import { outputOptions } from '../src/features/steering/transitions'
import { available, submit } from '../src/features/steering/transport'
import { steeringMessages } from '../src/locales/steeringMessages'

const target = { tenant: 'org', session: 'sid', user: 'owner', run: 'mid' }
for (const key of Object.keys(target)) assert.notEqual(draftKey(target), draftKey({ ...target, [key]: 'other' }))
for (const pair of Object.values(steeringMessages)) assert.ok(pair.en && pair.zh)
let seq = 0
function event(phase: string, text: string, revision = 1, id = 'guide') {
  const type = phase === 'queued' ? 'item.started' : phase === 'claimed' ? 'item.updated' : 'item.completed'
  return { v: 3, event_id: String(++seq), revision: seq, ts: seq, type, item_kind: 'steering', item_id: id,
    payload: { phase, run_id: 'mid', steering_id: id, text, revision, native_seq: seq } }
}
const store = createExecutionStoreV3()
store.applyEvent(event('queued','v1'))
const current = () => store.state.items.guide
assert.ok(editable(current(), target))
assert.ok(!editable(current(), { ...target, run: 'other' }))
store.applyEvent(event('queued','v2',2))
store.applyEvent(event('queued','v1'))
assert.equal(current().payload.text, 'v2')
store.applyEvent(event('claimed','v2',2))
assert.ok(!editable(current(),target))
store.applyEvent(event('queued','v2',2))
assert.equal(current().payload.phase,'claimed')
store.applyEvent({v:3, type:'run.completed', event_id:'end'})
assert.equal(current().payload.phase,'unknown')
store.applyEvent({...event('incorporated','v2',2),revision:1})
assert.equal(current().status,'completed')
store.applyEvent(event('queued','resurrection',3))
assert.equal(current().payload.text,'v2')
store.applyEvent(event('queued','secret',1,'removed'))
store.applyEvent(event('withdrawn','',2,'removed'))
assert.equal(store.state.items.removed.payload.text,'')
assert.equal(retryInput([{ role:'user', content:'request' },{ role:'assistant', message_id:'mid', content:'', _execV3:store }], 'mid')?.text, 'request\n\nv2')
const outputs = createExecutionStoreV3()
for (const name of ['A','B']) outputs.applyEvent({
  type:'item.completed',item_kind:'artifact',item_id:'presented:'+name,v:3,revision:1,event_id:name,
  payload:{callId:name,filename:name},
})
assert.equal(outputOptions(outputs.visibleItems.value).length,2)
const replace = event('incorporated','only B')
outputs.applyEvent({...replace,payload:{...replace.payload,replaces:['A']}})
assert.deepEqual(outputs.state.artifacts.map(file=>file.filename),['B'])
assert.deepEqual(outputOptions(outputs.visibleItems.value),[{id:'B',label:'B'}])
const file = new File(['test'], 'example.txt', { type:'text/plain' })
const draft = { text:'clarification', images:[], documents:[{file,kind:'md' as const}], references:[
  {name:'Example',scope:'personal' as const,kind:'document' as const,source_id:'source'},
] }
for (const native of [false,true]) {
  const local = {...target,desktop:{kernel:'kernel',native}}
  const calls:any[] = []
  ;(globalThis as any).__ASKAI_ELECTRON__ = { [native ? 'dshNativeSession':'dshCodeSession']: {
    steeringEnabled: async (sid:string,run:string) => sid==='kernel' && run==='mid',
    steer: async (id:string,body:any) => {
      calls.push({id,...body})
      if (body.method==='POST') throw Error('timeout')
      return {phase:'queued',revision:1,steering_id:'guide'}
    }
  } }
  assert.ok(await available(local))
  await assert.rejects(submit(local,{ method:'POST',request_id:'req' },draft,()=>true))
  assert.equal(calls.length,0)
  const ack = await submit(local,{method:'POST',request_id:'req',approval_action_id:'only-this'},draft,()=>false)
  assert.equal(ack.phase,'queued')
  assert.deepEqual(calls.map(c=>c.method),['POST','GET'])
  assert.deepEqual(calls.map(c=>c.request_id),['req','req'])
  assert.equal(calls[0].approval_action_id,'only-this')
  assert.equal(calls[0].attachments[0].data.length,4)
  assert.equal(calls[0].knowledge_references[0].source_id,'source')
}

const pendingDraft = { text: 'unsent', images: [], documents: [], references: [] }
saveDraft('tenant/user/session', 'turn-1', pendingDraft)
assert.equal(takeDraft('tenant/other/session', 'turn-1'), undefined)
assert.equal(takeDraft('tenant/user/session', 'turn-2'), undefined)
assert.equal(takeDraft('tenant/user/session', 'turn-1'), pendingDraft)
assert.equal(takeDraft('tenant/user/session', 'turn-1'), undefined)
console.log('Task steering checks passed')
