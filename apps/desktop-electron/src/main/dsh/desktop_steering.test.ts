import { presentedPath } from './presented_artifacts'
import assert from 'node:assert/strict'
import test from 'node:test'
import { DesktopCodeRuntime } from './desktop_code_runtime'
import { DesktopNativeRuntime } from './native_session/desktop_native_runtime'
import { DesktopBindingClient } from './desktop_binding_client'
import { NativeTurnProjection } from './native_turn_projection'
import { projectNativeEvent } from './native_event_projector'
import { isRuntimeArtifactPath, sourceChangePathsFromStatus } from './workspace_artifacts'
import { steeringBinding } from './steering/control'

function fixture(code: boolean) {
  const calls: Array<{ path: string; body: any; method: string }> = []
  const admissions: any[] = []
  const bindings = {
    startTurn: async () => {}, assertSessionOwner: async () => {}, projectEvents: async () => {},
    admitSteering: async (_id: string, input: any) => {
      admissions.push(input)
      return { prompt_suffix: 'trusted', references: ['docs'],claim_references: input.knowledge_references }
    },
  }
  const api = {
    request: async (path: string, opts: any = {}) => {
      calls.push({ path, method: opts.method || 'GET', body: opts.body })
      if (path.endsWith('/send')) return { accepted: true }
      if (path.includes('/events?')) return { events: [] }
      if (path.includes('/steering?run_id=') && !path.includes('request_id=')) return { enabled: true }
      if (path.includes('/steering')) return {
        steering_id: 'guide1', revision: 1, phase: opts.method === 'DELETE' ? 'withdrawn' : 'queued',
        approval_status: opts.body?.approval_action_id ? 'rejected' : undefined,
      }
      throw new Error(path)
    },
    streamNdjson: async (_path: string, _cb: unknown, signal: AbortSignal) =>
      new Promise(done => signal.addEventListener('abort', done)),
  }
  const pool = {
    refreshCredentials: async () => {},
    ensureRuntime: async () => ({ runtimeId: 'r', profile: { profile_version: 'v' } }),
  }
  const runtime: any = code
    ? new DesktopCodeRuntime({} as any, {} as any, {} as any, api as any, bindings as any)
    : new DesktopNativeRuntime(pool as any, {} as any, api as any, {clear() {}} as any, undefined, bindings as any)
  Object.assign(runtime, pool)
  const bound = { runtimeId: 'r', profileVersion: 'v', conversationId: 'c',
    ...(code ? {workspaceId:'w'} : {sandboxDir:'sandbox'}) }
  runtime.sessions.set('s', bound)
  const owner = runtime.turns || runtime
  return { runtime, owner, calls, admissions, bindings, bound }
}

test('desktop steering is disabled unless explicitly enabled', () => {
  delete process.env.MOVO_DSH_STEERING
  assert.deepEqual(steeringBinding('r'), {})
  process.env.MOVO_DSH_STEERING = '1'
  process.env.MOVO_DSH_STEERING_DESKTOP = '0'
  assert.deepEqual(steeringBinding('r'), {})
  delete process.env.MOVO_DSH_STEERING_DESKTOP
})

for (const mode of ['code', 'native']) {
  test(mode + ' retains a single owner, admits references and sends private files only to the local host', async t => {
    process.env.MOVO_DSH_STEERING = '1'
    const { runtime, owner, calls, admissions, bindings, bound } = fixture(mode === 'code')
    const { messageId: run } = await runtime.send('s', 'start')
    const active = owner.projections.get('s')
    const leases = owner.leases || owner.credentialLeases
    const lease = leases.get('s')
    t.after(() => { active.stop(); lease.stop() })
    assert.deepEqual(calls.find(c=>c.path.endsWith('/send'))?.body.steering, {
      run_id: run, generation: run, initial_bytes: 0,
    })
    const ctrl = runtime.steering
    assert.ok(await ctrl.available('s', run))
    const change = { run_id:run, generation:run, method:'POST', request_id:'req1',
      text:'test', knowledge_references:[{item_id:'id'}], approval_action_id:'approval1',
      attachments:[{ name:'doc.txt', relativePath:'folder/doc.txt', mediaType:'text/plain', data:new Uint8Array([1,2]) }],
      prompt_suffix:'malicious', permissionPreset:'full-access' }
    const saved = await ctrl.execute('s', change)
    assert.equal(saved.approval_status, 'rejected')
    assert.equal(admissions.at(-1).attachments, undefined)
    assert.equal(admissions.at(-1).text, 'test')
    assert.equal(admissions.at(-1).has_files,true)
    assert.equal(admissions.at(-1).approval_action_id,'approval1')
    const posted = calls.at(-1)!
    assert.equal(posted.path, '/v1/runtimes/r/sessions/s/steering')
    assert.equal(posted.body.prompt_suffix, 'trusted')
    assert.deepEqual(posted.body.claim_references, change.knowledge_references)
    assert.equal(posted.body.permissionPreset, undefined)
    assert.equal(posted.body.approval_action_id, 'approval1')
    assert.deepEqual(posted.body.files, [{ filename:'doc.txt', content_type:'text/plain', data:'AQI=',relative_path:'folder/doc.txt' }])
    const edit = {run_id:run,generation:run,steering_id:saved.steering_id,expected_revision:1}
    await ctrl.execute('s',{...edit,method:'PATCH',text:'new',request_id:'req2'})
    assert.equal(calls.at(-1)?.method, 'PATCH')
    assert.equal(calls.at(-1)?.path, posted.path + '/guide1')
    assert.equal((await ctrl.execute('s',{...edit,method:'DELETE',request_id:'req3'})).phase, 'withdrawn')
    await ctrl.execute('s',{...edit,method:'GET',request_id:'req3'})
    assert.ok(calls.at(-1)?.path.endsWith('request_id=req3'))
    const size = calls.length
    for (const capability of ['FILES','APPROVAL']) {
      const flag = 'MOVO_DSH_STEERING_' + capability
      process.env[flag] = '0'
      try { await assert.rejects(ctrl.execute('s',change), /capability_disabled/) }
      finally { delete process.env[flag] }
    }
    await assert.rejects(ctrl.execute('s',{...change,generation:'old'}), /invalid/)
    await assert.rejects(ctrl.execute('s',{...change,attachments:[{...change.attachments[0],relativePath:'../doc.txt'}]}), /relative/)
    await assert.rejects(ctrl.execute('s',{...edit,method:'PATCH',steering_id:'../send',request_id:'req4'}),/invalid/)
    active.turn.holdTerminal()
    await assert.rejects(ctrl.execute('s',change), /steerable/)
    active.turn.releaseTerminal()
    const admit = bindings.admitSteering
    bindings.admitSteering = async () => { throw new Error('denied') }
    await assert.rejects(ctrl.execute('s',change), /denied/)
    bindings.admitSteering = admit
    const pending = ctrl.execute('s',change)
    runtime.identityEpoch++
    await assert.rejects(pending, /steerable/)
    const moved = ctrl.execute('s',change)
    if ('workspaceId' in bound) bound.workspaceId='other'
    else bound.sandboxDir='other'
    await assert.rejects(moved, /steerable/)
    assert.equal(calls.length, size)
    assert.equal(owner.projections.get('s'),active)
    assert.equal(leases.get('s'),lease)
    assert.equal(calls.filter(call=>call.path.endsWith('/send')).length, 1)
  })
}

test('desktop governance uses the authenticated device and bound message', async () => {
  const client = new DesktopBindingClient({get:()=>({backend_url:'https://example.test',auth_token:'token'})} as any,
    {get:async ()=>'device'} as any, async (url,opts)=>{
      assert.equal(url,'https://example.test/api/desktop/dsh/sessions/session/turns/steering-admission')
      assert.equal(new Headers(opts?.headers).get('authorization'),'Bearer token')
      assert.deepEqual(JSON.parse(String(opts?.body)),{device_id:'device',message_id:'run',method:'PATCH',
        text:'test',knowledge_references:[]})
      return Response.json({code:0,data:{prompt_suffix:'',references:[]}})
    })
  assert.deepEqual(await client.admitSteering('session',{run_id:'run',method:'PATCH',text:'test'}),{prompt_suffix:'',references:[]})
})

test('steering transitions use stable identifiers, preserve chronology and strip private fields', () => {
  const native=(cursor:number,nativeType:string,data:any)=>({cursor,nativeType,time:1000+cursor,data})
  const guide=(cursor:number,phase:string)=>native(cursor,'movo/steering',{
    run_id:'r',generation:'r',request_id:'req',steering_id:'g',native_seq:3,revision:1,phase,text:'test',
    object_path:'private', attachments:[{filename:'a.txt',size:2,local_path:'private'}],
  })
  const projector = new NativeTurnProjection('s')
  const answer = native(1,'assistant/message',{turn:1,step:1,message:{content:'first'}})
  assert.deepEqual(projector.accept(answer),[])
  assert.deepEqual(projector.accept(guide(2,'queued')),[])
  assert.deepEqual(projector.accept(guide(3,'claimed')),[])
  const flushed = projector.accept(native(4,'step/start',{}))
  assert.deepEqual(flushed.map(e=>e.item_kind),['commentary','steering','steering'])
  const [event] = projector.accept(guide(5,'incorporated'))
  assert.equal(event.item_id,'steer:g')
  assert.equal(event.event_id,projectNativeEvent('s',guide(9,'incorporated'))?.event_id)
  assert.doesNotMatch(JSON.stringify(event),/private/)
  assert.equal(projectNativeEvent('s',guide(6,'withdrawn'))?.payload.text,'')
  assert.equal(projectNativeEvent('s',guide(7,'bad')),null)
  projector.accept(native(8,'assistant/message',{turn:1,step:2,message:{content:'second'}}))
  const end = projector.accept(native(9,'turn/end',{}))
  assert.deepEqual(end.map(e=>e.item_kind),['final_answer',undefined])
})

test('only generated steering directories are excluded from task changes', () => {
  const file='.movo-steering-1777c887-9bc0-4431-b228-0f28a3f36fd3/0-a.txt'
  assert.ok(isRuntimeArtifactPath(file))
  assert.deepEqual(sourceChangePathsFromStatus('?? '+file+'\0?? .movo-steering-project/readme\0'),['.movo-steering-project/readme'])
})

test('replacement suppresses a selected call only after incorporation and only in its original turn', () => {
  const event = (n: number, id: string) => ({
    nativeType:'deliverables/presented', nativeSeq:n, cursor:n, time:n,
    data:{callId:id, files:[{path:'report-'+n+'.txt'}]},
  })
  const start={nativeType:'turn/start',cursor:2,time:2,data:{turn:2}}
  const original = [event(1,'A'), start, event(3,'A'), event(4,'B')]
  const replacement={nativeType:'movo/steering',cursor:5,time:5,data:{phase:'incorporated',replaces:['A']}}
  const events = [...original,replacement,event(6,'A')]
  assert.equal(projectNativeEvent('s',original[2])?.payload.callId,'A')
  assert.throws(()=>presentedPath(events,'v2:3:0'),/unavailable/)
  for(const index of [1,4,6]) assert.equal(presentedPath(events,'v2:'+index+':0'),'report-'+index+'.txt')
  replacement.data.phase='withdrawn'
  assert.equal(presentedPath(events,'v2:3:0'),'report-3.txt')
})
