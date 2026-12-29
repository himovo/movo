import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import { RuntimeHttpServer } from '../src/runtime-http-server.mjs'
import { ContainerPluginRuntimePool } from '../src/container-plugin-runtime.mjs'
import { IsolatedPluginRuntimePool } from '../src/isolated-plugin-runtime.mjs'
import { TEMPORAL_CONTEXT } from './support/runtime-admission.mjs'

async function listen(server) {
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  return 'http://127.0.0.1:'+server.address().port
}

// Only the lease manager is simulated. Both paths end at a real DSH HTTP Host.
for (const mode of ['process','container-forwarder']) {
  test('steering through '+mode,{timeout:150000},async t=>{
    const root = await mkdtemp(join(tmpdir(),'steering-isolated-'))
    let pool, child, manager, front
    t.after(async()=>{
      front?.close()
      await pool?.disposeAll()
      manager?.close()
      await child?.stop()
      await rm(root,{recursive:true,force:true})
    })
    if (mode==='process') pool = new IsolatedPluginRuntimePool(root)
    else {
      const token = crypto.randomUUID()
      child = new RuntimeHttpServer({storageRoot:root,authToken:token})
      const {port} = await child.start()
      manager = createServer((req,res)=>{
        req.resume()
        res.end(JSON.stringify({lease_id:'d'.repeat(32),host:'127.0.0.1',port,token}))
      })
      pool = new ContainerPluginRuntimePool({managerUrl:await listen(manager),managerToken:'test'})
    }
    const {runtimeId} = await pool.create({isolationKey:'steering-isolation',profileVersion:'test'})
    front = createServer((req,res)=>pool.forward(pool.get(runtimeId),req,res))
    const base = await listen(front)+'/v1/runtimes/'+runtimeId+'/sessions'
    async function request(path,method,body) {
      const res = await fetch(base+path,{method,body:JSON.stringify(body),headers:{'content-type':'application/json'}})
      const data = await res.json()
      assert.ok(res.ok,JSON.stringify(data))
      return data
    }
    await request('','POST',{sessionId:'s'})
    const steering = {run_id:'r',generation:'r'}
    await request('/s/send','POST',{steering,mode:'prompt',temporalContext:TEMPORAL_CONTEXT,
      content:[{type:'text',data:{text:'[slow] initial'}}]})
    const prompt = {...steering,request_id:'a',text:'first'}
    const first = await request('/s/steering','POST',prompt)
    const key = '/s/steering/'+first.steering_id
    const second = await request(key,'PATCH',{...prompt,request_id:'b',expected_revision:1,text:'second'})
    assert.equal(second.revision,2)
    const extra = await request('/s/steering','POST',{...prompt,request_id:'c'})
    const withdrawn = await request('/s/steering/'+extra.steering_id,'DELETE',
      {...steering,request_id:'d',expected_revision:1})
    assert.equal(withdrawn.phase,'withdrawn')
    for (let i=0;i<100;i++) {
      const {events} = await request('/s/events','GET')
      if (events.some(e=>e.nativeType==='turn/end')) {
        assert.equal(events.filter(e=>e.nativeType==='turn/start').length,1)
        assert.deepEqual(events.filter(e=>e.nativeType==='movo/steering' && e.data.phase==='incorporated')
          .map(e=>e.data.text),['second'])
        return
      }
      await delay(100)
    }
    assert.fail('turn did not finish')
  })
}
