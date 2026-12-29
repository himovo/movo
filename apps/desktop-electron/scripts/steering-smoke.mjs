// Run after npm run compile, with the sibling chat-api host dependencies installed.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, mkdir, rm, readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { RuntimeHttpServer } from '../../../services/chat-api/dsh/runtime-host/src/runtime-http-server.mjs'
import { DshRuntimeApiClient } from '../dist/main/dsh/runtime_api_client.js'
import { DesktopNativeRuntime } from '../dist/main/dsh/native_session/desktop_native_runtime.js'
import { DesktopCodeRuntime } from '../dist/main/dsh/desktop_code_runtime.js'

process.env.MOVO_DSH_STEERING = '1'
const authToken = 'steering-smoke-' + crypto.randomUUID()
for (const mode of ['code','native']) {
  test(mode + ' desktop runtime through local HTTP host and actual DSH loop', { timeout: 180000 }, async t => {
    const root = await mkdtemp(join(tmpdir(),'desktop-steering-'))
    const held = Promise.withResolvers()
    const done = Promise.withResolvers()
    const saved = []
    const checks = []
    const calls = []
    const model = createServer(async (req,res)=>{
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      if(req.url === '/model/generate/steering-check') {
        checks.push(JSON.parse(Buffer.concat(chunks).toString()))
        res.writeHead(200,{'content-type':'application/json'})
        res.end('{"allowed":true}')
        return
      }
      calls.push(Buffer.concat(chunks).toString())
      const respond = ()=>{
        res.writeHead(200, {'content-type':'application/x-ndjson'})
        res.end([{type:'text-delta',text:'done'},{type:'finish',reason:{kind:'stop'}}].map(x=>JSON.stringify(x)).join('\n')+'\n')
      }
      if (calls.length===1) held.resolve(respond)
      else respond()
    })
    const host = new RuntimeHttpServer({storageRoot:join(root,'storage'),authToken})
    let runtime
    t.after(async()=>{
      model.closeAllConnections()
      model.close()
      runtime?.clearAccountState()
      await host.stop()
      await rm(root,{recursive:true,force:true})
    })
    await new Promise(resolve=>model.listen(0,'127.0.0.1',resolve))
    const { port } = await host.start()
    const api = new DshRuntimeApiClient(()=>({baseUrl:'http://127.0.0.1:'+port,authToken}))
    const post = (path,body)=>api.request(path,{method:'POST',body,timeoutMs:120000})
    const { runtimeId } = await post('/v1/runtimes',{
      isolationKey:'desktop:'+mode+':steering',profileVersion:'v1',
      ...(mode==='native'?{desktopNative:{enabled:true,browserCdpBaseUrl:'ws://127.0.0.1:9',browserCdpToken:authToken,enableCua:false}}:{}),
      modelProfile:{profileVersion:'v1',modelInstanceId:'test',modelName:'test',gatewayUrl:'http://127.0.0.1:'+model.address().port+'/model/generate',accessToken:'test'},
    })
    const project = join(root,'project')
    await mkdir(project)
    const base = '/v1/runtimes/'+runtimeId
    const workspace = mode==='code' ? await post(base+'/workspaces',{path:project,title:'Test'}) : {}
    const id = 'dsh-'+mode+'-steering'
    const session = await post(base+'/sessions',{sessionId:id,presetId:mode==='code'?'code':'askai-desktop-native',workspaceId:workspace.workspaceId})
    const binding = {
      assertSessionOwner:async()=>{}, startTurn:async()=>{},
      admitSteering:async(_s,input)=>({prompt_suffix:'',references:[],claim_references:input.knowledge_references}),
      projectEvents:async(_s,_m,events)=>{
        saved.push(...events)
        if(events.some(e=>e.type==='run.completed')) done.resolve()
        if(events.some(e=>e.type==='run.failed')) done.reject(new Error('failed turn'))
      },
    }
    const pool={ensureRuntime:async()=>({runtimeId,profile:{profile_version:'v1'}}),refreshCredentials:async()=>{},clear(){}}
    runtime=mode==='code'?new DesktopCodeRuntime({}, {}, {},api,binding)
      :new DesktopNativeRuntime(pool,{},api,{clear(){}},undefined,binding)
    Object.assign(runtime,pool)
    runtime.sessions.set(id,{runtimeId,profileVersion:'v1',conversationId:'conversation',
      ...(mode==='code'?{workspaceId:workspace.workspaceId}:{sandboxDir:session.workingDirectory})})
    const {messageId:run} = await runtime.send(id,'Initial prompt')
    const finish=await Promise.race([held.promise,done.promise])
    const ctrl=runtime.steering
    assert.equal(await ctrl.available(id,run),true)
    const input={run_id:run,generation:run,request_id:'add',method:'POST',text:'BEFORE_EDIT'}
    const first=await ctrl.execute(id,input)
    const next=await ctrl.execute(id,{...input,steering_id:first.steering_id,request_id:'update',expected_revision:1,
      method:'PATCH',text:'AFTER_EDIT',knowledge_references:[{id:'doc'}],attachments:[{name:'desk.txt',mediaType:'text/plain',data:Buffer.from('desktop')}]})
    assert.equal(next.revision,2)
    const third=await ctrl.execute(id,{...input,request_id:'other',text:'WITHDRAWN'})
    await ctrl.execute(id,{...input,method:'DELETE',request_id:'withdraw',steering_id:third.steering_id,expected_revision:1})
    finish()
    await done.promise
    assert.equal(calls.length,2)
    assert.deepEqual(checks,[{session_id:id,run_id:run,text:'AFTER_EDIT',knowledge_references:[{id:'doc'}]}])
    assert.match(calls[1],/AFTER_EDIT/)
    assert.doesNotMatch(calls[1],/BEFORE_EDIT|WITHDRAWN/)
    assert.equal(saved.filter(e=>e.type==='run.started').length,1)
    assert.equal(saved.filter(e=>e.type==='run.completed').length,1)
    assert.deepEqual(saved.filter(e=>e.item_kind==='steering').map(e=>e.payload.phase),
      ['queued','queued','queued','withdrawn','claimed','incorporated'])
    const cwd = mode==='code'?project:session.workingDirectory
    const folders=(await readdir(cwd)).filter(name=>name.startsWith('.movo-steering-'))
    assert.equal(folders.length,1)
    assert.equal(await readFile(join(cwd,folders[0],'0-desk.txt'),'utf8'),'desktop')
  })
}
