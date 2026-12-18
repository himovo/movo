const { app } = require('electron')
const { randomUUID } = require('node:crypto')
const { execFileSync, spawn } = require('node:child_process')
const { mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { createServer } = require('node:http')
const { setTimeout: delay } = require('node:timers/promises')
const assert = require('node:assert/strict')
const { DshRuntimeLauncher } = require('../../dist/main/dsh/runtime_launcher')
const { DshRuntimeApiClient } = require('../../dist/main/dsh/runtime_api_client')
const { ElectronDshRuntimeProcessFactory } = require('../../dist/main/dsh/electron_runtime_process')
const { locateMacCuaHelperExecutable } = require('../../dist/main/dsh/native_session/cua_helper_locator')

process.env.MOVO_SOURCE_DIR = resolve(__dirname, '../../../..')
const id = randomUUID()
const title = 'MOVO probe ' + id.slice(0, 8)
const marker = 'CUA-' + id.slice(-12)
const bundle = 'test.movo.probe.' + id
const root = mkdtempSync(join(tmpdir(), 'movo-native-'))
app.setPath('userData', root)

function launchFixture() {
  const contents = join(root, 'MovoProbe.app/Contents')
  const binary = join(contents, 'MacOS/MovoProbe')
  mkdirSync(join(contents, 'MacOS'), { recursive: true })
  const plist = readFileSync(join(__dirname, 'Info.plist'), 'utf8')
  writeFileSync(join(contents, 'Info.plist'), plist.replace('test.movo.temporaryprobe', bundle))
  execFileSync('swiftc', [join(__dirname, 'Probe.swift'), '-o', binary])
  return spawn(binary, [join(root, 'result'), title])
}

function program() {
  return `
    const app = await tools.cua({method:'getApp',params:{selector:'${bundle}'}})
    if (app.bundleId !== '${bundle}') throw Error('Unexpected probe application')
    const appHandle = app.appHandle
    const windows = await tools.cua({method:'listWindows',params:{appHandle}})
    const target = windows.find(w => w.title === '${title}' && w.isOnScreen)
    if (!target) throw Error('Probe not visible')
    const params = {appHandle, windowId:target.windowId}
    const capture = () => tools.cua({method:'screenshot',params})
    const before = await capture()
    inspect(before)
    await tools.cua({method:'click',params:{...params,x:Math.floor(before.width/2),y:Math.floor(before.height*.55)}})
    await tools.cua({method:'typeText',params:{appHandle,text:'${marker}'}})
    inspect(await capture())
  `
}

async function run() {
  assert.equal(process.platform, 'darwin')
  const launcher = new DshRuntimeLauncher({
    storageRoot: join(root,'storage'), controlRoot: join(root,'control'),
    processFactory: new ElectronDshRuntimeProcessFactory(), startupTimeoutMs: 90000, maxConsecutiveRestarts: 0,
  })
  const api = new DshRuntimeApiClient(() => launcher.connection())
  const post = (url,body) => api.request(url,{method:'POST',body})
  let requests = 0
  let images = []
  const server = createServer(async (req,res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const data = JSON.parse(Buffer.concat(chunks))
    const replies = data.messages.filter(m=>m.role==='tool').flatMap(m=>m.content)
    images = replies.filter(x=>x.type==='image_url').map(x=>x.image_url.url)
    const events = requests++ === 0 ? [
      {type:'tool-call',id:'probe',name:'run_code',arguments:JSON.stringify({description:'Check isolated app',code:program()})},
      {type:'finish',reason:{kind:'tool-calls'}},
    ] : [{type:'text-delta',text:'Done'},{type:'finish',reason:{kind:'stop'}}]
    if (requests > 1 && images.length !== 2) console.error(replies.find(x=>x.type==='text')?.text.slice(0,400))
    res.writeHead(200,{'content-type':'application/x-ndjson'})
    res.end(events.map(e=>JSON.stringify(e)).join('\n')+'\n')
  })
  let fixture
  try {
    fixture = launchFixture()
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
    assert.equal((await launcher.start()).phase,'ready')
    const rt = await post('/v1/runtimes',{
      isolationKey:'desktop:'+id, profileVersion:id,
      desktopNative:{enabled:true,enableCua:true,cuaHelperPath:locateMacCuaHelperExecutable()},
      modelProfile:{profileVersion:id,modelInstanceId:'probe',modelName:'probe',visionEnabled:true,
        gatewayUrl:'http://127.0.0.1:'+server.address().port+'/model',accessToken:id},
    })
    const base = '/v1/runtimes/'+rt.runtimeId
    const status = await api.request(base+'/cua/status')
    assert.ok(status.systemStatus?.accessibility && status.systemStatus?.screenRecording,'Missing macOS permissions')
    const session = await post(base+'/sessions',{sessionId:id,presetId:'askai-desktop-native'})
    assert.ok(session.capabilityTools.includes('cua'))
    const path = base+'/sessions/'+id
    const now = new Date().toISOString()
    await post(path+'/send',{mode:'prompt',content:[{type:'text',data:{text:'Test MovoProbe only'}}],
      temporalContext:{captured_at_utc:now,user_local_time:now,user_timezone:'UTC'}})
    const deadline = Date.now()+60000
    while (Date.now()<deadline && requests<2) {
      const {questions} = await api.request(path+'/questions')
      for (const item of questions) {
        const [q] = item.questions
        assert.equal(q.id,'cua-app-access')
        assert.equal(q.intent.subject.name,'MovoProbe')
        assert.equal(fixture.exitCode,null)
        await post(path+'/questions/'+encodeURIComponent(item.id)+'/answer',{answers:[{id:q.id,selected:[q.intent.approve]}]})
      }
      await delay(150)
    }
    assert.equal(images.length,2)
    assert.notEqual(images[0],images[1])
    assert.equal(readFileSync(join(root,'result'),'utf8'),marker)
    const evidence = mkdtempSync(join(tmpdir(),'movo-native-evidence-'))
    images.forEach((url,i)=>{
      const match = /^data:image\/(webp|png|jpeg);base64,(.+)$/.exec(url)
      assert.ok(match)
      writeFileSync(join(evidence,(i?'after':'before')+'.'+match[1]),Buffer.from(match[2],'base64'))
    })
    console.log('Verified',marker,evidence)
  } finally {
    fixture?.kill()
    server.close()
    await launcher.stop()
  }
}

app.whenReady().then(run).then(()=>finish(0),error=>{console.error(error);finish(1)})
function finish(code) {
  rmSync(root,{recursive:true,force:true})
  app.exit(code)
}
