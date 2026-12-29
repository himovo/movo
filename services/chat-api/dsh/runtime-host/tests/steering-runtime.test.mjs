import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtemp, rm, readdir, readFile } from 'node:fs/promises'
import { KernelRuntime } from '../src/kernel-runtime.mjs'

const temporalContext = { captured_at_utc:'2026-08-20T00:00:00Z',
  user_local_time:'2026-08-20T08:00:00+08:00', user_timezone:'Asia/Shanghai' }
const id = 'code-steering'
const binding = {run_id:'message-1',generation:'gen-1'}
const prompt = {sessionId:id,mode:'prompt',content:[{type:'text',data:{text:'Start task'}}],temporalContext}
const files = data=>[{filename:'row.txt',content_type:'text/plain',data:Buffer.from(data).toString('base64')}]

test('real Code turn: one runner, versioned input, replay, no stale work', {timeout:120000}, async t=>{
  const root = await mkdtemp(join(tmpdir(),'movo-steering-'))
  const held = Promise.withResolvers()
  const deniedOnly = Promise.withResolvers()
  const calls = []
  const server = createServer(async (req,res)=>{
    const parts = []
    for await (const part of req) parts.push(part)
    if (req.url.endsWith('/steering-check')) {
      const body = JSON.parse(Buffer.concat(parts))
      assert.equal(req.headers.authorization, 'Bearer test')
      assert.equal(body.session_id, id)
      res.end(JSON.stringify({allowed:body.text !== 'REVOKED'}))
      return
    }
    calls.push(Buffer.concat(parts).toString())
    const respond = ()=>{
      res.writeHead(200,{'content-type':'application/x-ndjson'})
      res.end([{type:'text-delta',text:'ok'}, {type:'finish',reason:{kind:'stop'}}]
        .map(e=>JSON.stringify(e)).join('\n')+'\n')
    }
    if (calls.length===1) held.resolve(respond)
    else if (calls.length===3) deniedOnly.resolve(respond)
    else respond()
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const opts = {runtimeId:'p0', isolationKey:'tenant:steering', profileVersion:'v1',storageRoot:root,
    modelProfile:{profileVersion:'v1',modelInstanceId:'test',modelName:'test',visionEnabled:true,
      gatewayUrl:'http://127.0.0.1:'+server.address().port+'/internal/dsh/model/generate',accessToken:'test'}}
  let runtime = new KernelRuntime(opts)
  t.after(async()=>{
    server.closeAllConnections()
    server.close()
    await runtime.dispose()
    await rm(root,{recursive:true,force:true})
  })
  await runtime.start()
  await runtime.createSession({sessionId:id,presetId:'code',cwd:root})
  async function route(method, data, key) {
    const req = {method, async *[Symbol.asyncIterator]() {yield Buffer.from(JSON.stringify(data))}}
    const reply = {writeHead(status){this.status=status},end(raw){this.body=JSON.parse(raw)}}
    await runtime.steering(req,reply,id,key,new URLSearchParams(data))
    return reply
  }
  const completed = Promise.withResolvers()
  const sub = runtime.subscribeEvents(id,0,event=>{
    if (event.nativeType==='turn/end') completed.resolve()
  })
  assert.equal((await route('GET',binding)).body.enabled,false)
  await runtime.send({...prompt,steering:binding})
  const finish = await held.promise
  const create = {...binding,request_id:'a',text:'OLD',files:files('deleted')}
  assert.equal((await route('POST',{...create,generation:'stale'})).status,409)
  const [first,retry] = await Promise.all([route('POST',create),route('POST',create)])
  assert.equal(first.body.phase,'queued',JSON.stringify(first.body))
  assert.deepEqual(first.body,retry.body)
  assert.equal((await route('POST',{...create,text:'conflict'})).status,409)
  const key = first.body.steering_id
  const update = {...binding,request_id:'b',expected_revision:1,text:'NEW_VALUE',files:files('published')}
  update.files.push({filename:'sample.png',relative_path:'folder/sample.png',content_type:'image/png',
    data:'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAKklEQVR4nGMQj7hNU8QwasGoBaMWjFowasGoBaMWjFowasGoBaMWDBULAFDvKEx9Oak2AAAAAElFTkSuQmCC'})
  update.prompt_suffix = '\nAuthorized reference: knowledge-1'
  update.references = ['knowledge-1']
  const changed = await route('PATCH',update,key)
  assert.equal(changed.body.revision,2,JSON.stringify(changed.body))
  assert.equal((await route('PATCH',{...update,request_id:'c'},key)).status,409)
  const extra = await route('POST',{...create,request_id:'d',text:'REMOVED'})
  const del = await route('DELETE',{...binding,request_id:'e',expected_revision:1},extra.body.steering_id)
  assert.equal(del.body.phase,'withdrawn')
  const folders = async()=> (await readdir(root)).filter(n=>n.startsWith('.movo-steering-'))
  assert.deepEqual(await folders(),[])
  assert.equal((await route('POST',{...create,request_id:'denied',text:'REVOKED'})).body.phase,'queued')
  finish()
  await completed.promise
  sub.unsubscribe()
  assert.equal(calls.length,2)
  assert.match(calls[1],/NEW_VALUE/)
  assert.match(calls[1],/knowledge-1/)
  assert.match(calls[1],/folder\/sample.png/)
  assert.match(calls[1],/data:image\/png;base64,iVBOR/)
  assert.doesNotMatch(calls[1],/REMOVED|OLD|REVOKED/)
  assert.equal((await folders()).length,1)
  assert.equal(await readFile(join(root,(await folders())[0],'0-row.txt'),'utf8'),'published')
  assert.equal((await route('GET',binding)).body.enabled,false)
  const events = ()=>{
    const stream = runtime.subscribeEvents(id,0,()=>{})
    stream.unsubscribe()
    return stream.replay.filter(e=>e.nativeType==='movo/steering').map(e=>[e.data.phase,e.data.revision,e.data.native_seq])
  }
  const original = events()
  assert.deepEqual(original.map(e=>e[0]),['queued','queued','queued','withdrawn','queued','claimed','claimed','incorporated','failed'])
  await runtime.dispose()
  runtime = new KernelRuntime(opts)
  await runtime.start()
  await runtime.resumeSession(id)
  assert.deepEqual(events(),original)
  const head = runtime.headCursor(id)
  assert.equal(runtime.recoveredTurn(id,'other'),undefined)
  const snapshot = runtime.recoveredTurn(id,binding.run_id)
  assert.equal(snapshot[0].cursor,head+1)
  assert.equal(snapshot.at(-1).nativeType,'turn/end')
  assert.equal(runtime.recoveredTurn(id,binding.run_id),snapshot)
  assert.equal((await route('GET',{run_id:binding.run_id,request_id:'b'})).body.phase,'incorporated')
  assert.equal((await route('POST',{...create,request_id:'f'})).status,409)
  const closed = Promise.withResolvers()
  const listener = runtime.subscribeEvents(id,runtime.headCursor(id),event=>{
    if (event.nativeType==='turn/end') closed.resolve()
  })
  const second = {run_id:'message-2',generation:'gen-2'}
  await runtime.send({...prompt,steering:second})
  const end = await deniedOnly.promise
  assert.equal((await route('POST',{...second,text:'REVOKED',request_id:'solo'})).body.phase,'queued')
  end()
  await closed.promise
  listener.unsubscribe()
  assert.equal(calls.length,3)
  assert.equal((await route('GET',{...second,request_id:'solo'})).body.phase,'failed')
})
