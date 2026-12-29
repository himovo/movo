import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

// Expose only MOVO's test handles in memory. Leave the installed DSH modules untouched.
const host = new URL('../../services/chat-api/dsh/runtime-host/src/kernel-runtime.mjs', import.meta.url)
const hook = registerHooks({ load(url, context, next) {
  const result = next(url, context)
  if (url !== host.href) return result
  const source = String(result.source).replace('  headCursor(sessionId) {', `
  probe(id) { return [this.#ctx, this.#requireAgent(id), this.#turnContext, createUserMessage] }
  headCursor(sessionId) {`)
  return { ...result, source }
}})
const { KernelRuntime } = await import(host)
hook.deregister()
const child = process.argv[2] === '--interrupt'
const root = child ? process.argv[3] : await mkdtemp(join(tmpdir(), 'movo-steering-'))
let calls = [], onRequest, waiting
const server = createServer(async (req, res) => {
  const chunks = []
  for await (const part of req) chunks.push(part)
  calls.push(Buffer.concat(chunks).toString())
  if (calls.length === 1) onRequest?.()
  res.writeHead(200, { 'content-type': 'application/x-ndjson' })
  if (waiting && calls.length===1) {
    res.end([{type:'tool-call',id:'wait1',name:'wait_agent',arguments:'{"timeout_ms":10000}'},
      {type:'finish',reason:{kind:'tool-calls'}}].map(x=>JSON.stringify(x)).join('\n')+'\n')
    return
  }
  res.end([{type:'text-delta', text:'done'}, {type:'finish', reason:{kind:'stop'}}]
    .map(x => JSON.stringify(x)).join('\n') + '\n')
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const runtime = new KernelRuntime({
  runtimeId:'runtime-code-e2e', isolationKey:'tenant:code-e2e', profileVersion:'profile-code-e2e',
  storageRoot:root, modelProfile:{
    profileVersion:'profile-code-e2e', modelInstanceId:'managed-model', modelName:'managed-model',
    gatewayUrl:'http://127.0.0.1:' + server.address().port + '/model', accessToken:'test-token',
  },
})
const timer = setTimeout(() => { console.error('timeout'); process.exit(2) }, 120000)
async function scenario(name) {
  const id = 'probe-' + name
  if (name === 'restart' && !child) await runtime.resumeSession(id)
  else await runtime.createSession({sessionId:id, presetId:'code', cwd:root})
  const [ctx, agent, scope, make] = runtime.probe(id)
  const msg = text => make({content:[{type:'text',text}],source:{kind:'user'}})
  const a = msg('P0_ALPHA'), b = msg('P0_BETA'), c = msg('P0_GAMMA')
  const q = agent.inbox
  const events = () => runtime.subscribeEvents(id,0,()=>{}).replay
  const count = type => events().filter(e=>e.nativeType===type).length
  const has = (m) => events().some(e=>e.nativeType==='user/message' && e.data.id===m.id)
  const send = async () => {
    await runtime.send({sessionId:id,mode:'prompt',content:[{type:'text',data:{text:'Start'}}],
      temporalContext:{captured_at_utc:'2026-08-20T00:00:00Z',user_local_time:'2026-08-20T08:00:00+08:00',user_timezone:'Asia/Shanghai'}})
    await agent.whenIdle()
  }
  waiting = name==='wait'
  calls = []
  onRequest = undefined
  if (name === 'restart' && !child) {
    const old = q.nextTurn.find(m=>JSON.stringify(m).includes('P0_ALPHA'))
    assert.ok(old)
    assert.ok(q.remove(old.id))
    await send()
    assert.equal(calls.length,1)
    assert.ok(!calls[0].includes('P0_ALPHA'))
    console.log('PASS restart: restored claim removed before fresh input')
    return
  }
  if (name === 'idle') {
    agent.inject(a)
    await agent.whenIdle()
    assert.equal(count('turn/start'),0)
    assert.ok(q.remove(a.id))
    agent.steer(b)
    await agent.whenIdle()
    assert.equal(count('turn/start'),1)
    assert.ok(has(b))
    console.log('PASS idle: inject parked, steer woke')
    return
  }
  let locked, nested, cleaned, replaced, removed, once = false
  const doc = {documents:[{filename:'P0_FILE.txt',object_path:'test/P0_FILE.txt'}]}
  const off = [
    ctx.on('agent/pre-step',async (p,next)=>{
      if (p.agent===agent && p.step===2) {
        if (name==='reject') return {kind:'reject'}
        if (name==='error'||name==='raw') throw new Error('expected P0 fault')
        if (name==='restart') { await delay(800); process.kill(process.pid,'SIGKILL') }
      }
      return next()
    },{global:true}),
    ctx.on('agent/turn-stopping',p=>{
      if (p.agent===agent && name==='tail' && !once) { once=true; agent.inject(a) }
    },{global:true}),
    ctx.on('agent/inbox/claimed',p=>{
      if (p.agent===agent && p.message.id===b.id) {
        locked = !q.remove(b.id)
        scope.update(id,doc)
      }
    },{global:true}),
    ctx.on('session/event',(session,e)=>{
      if (session===agent.session && waiting && e.type==='tool/call') setTimeout(()=>agent.inject(a),100)
      if (session!==agent.session || e.type!=='turn/end' || name!=='error') return
      try { q.remove(a.id) } catch (err) { nested=String(err) }
      queueMicrotask(()=>{ cleaned=q.remove(a.id) })
    },{global:true})
  ]
  onRequest = () => {
    if (name==='tail'||waiting||name==='control') return
    agent.inject(a)
    if (name==='batch') { agent.inject(b); agent.inject(c) }
    if (name==='edit') {
      replaced=q.replace(a.id,b)
      agent.inject(c)
      removed=q.remove(c.id)
    }
    if (name==='cancel') { agent.cancel({kind:'user'}); agent.inject(c) }
    if (name==='leak') { scope.update(id,doc); q.remove(a.id); agent.inject(c) }
  }
  await send()
  off.forEach(stop=>stop())
  const end = events().find(e=>e.nativeType==='turn/end')?.data.reason
  console.log(name, calls.length, count('turn/start'), end?.kind, q.nextStep.length, q.nextTurn.length, nested || '')
  assert.equal(count('turn/start'),1)
  assert.equal(calls.length,['edit','tail','leak','batch','wait'].includes(name)?2:1)
  if (name==='raw') assert.ok(end.kind==='error' && q.nextTurn[0]?.id===a.id && q.remove(a.id))
  if (name==='control') assert.equal(end.kind,'completed')
  if (name==='batch') assert.match(calls[1],/P0_ALPHA.*P0_BETA.*P0_GAMMA/s)
  if (waiting) {
    assert.ok(has(a))
    assert.match(JSON.stringify(events().filter(e=>e.nativeType==='tool/result')),/timedOut.{0,5}false/)
  }
  if (name==='edit') {
    assert.ok(replaced && removed && locked && has(b) && !has(a) && !has(c))
    assert.match(calls[1],/P0_BETA/)
    assert.doesNotMatch(calls[1],/P0_ALPHA|P0_GAMMA/)
    assert.match(calls[1],/P0_FILE/)
  }
  if (name==='tail') assert.ok(has(a))
  if (name==='reject') assert.ok(end.kind==='blocked' && !has(a) && !q.hasPending)
  if (name==='error') assert.ok(end.kind==='error' && nested && cleaned && !q.hasPending)
  if (name==='cancel') assert.ok(end.kind==='aborted' && q.remove(c.id) && !q.hasPending)
  if (name==='leak') assert.ok(!has(a) && calls[1].includes('P0_FILE'))
  console.log('PASS',name)
}
try {
  if (!child) {
    const result = spawnSync(process.execPath,[fileURLToPath(import.meta.url),'--interrupt',root],{timeout:60000,stdio:'inherit'})
    assert.equal(result.signal,'SIGKILL')
  }
  await runtime.start()
  for (const name of child?['restart']:['idle','edit','tail','reject','error','cancel','leak','restart','control','raw','batch','wait']) await scenario(name)
} finally {
  clearTimeout(timer)
  await runtime.dispose()
  server.close()
  if (!child) await rm(root,{recursive:true,force:true})
}
