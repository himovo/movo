import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { RuntimeHttpServer } from '../src/runtime-http-server.mjs'
import { withModelServer, ndjson, TEMPORAL_CONTEXT } from './support/runtime-admission.mjs'

test('authenticated local Code profile can bind a directory, execute and recover', async () => {
  const root = await mkdtemp(join(tmpdir(), 'movo-code-placement-'))
  const project = join(root, 'project')
  await mkdir(project)
  let host
  await withModelServer((req, res) => {
    req.resume()
    ndjson(res, [{ type: 'text-delta', text: 'LOCAL_CODE_OK' }, { type: 'finish', reason: { kind: 'stop' } }])
  }, async gatewayUrl => {
    const spec = { isolationKey: 'desktop-placement', profileVersion: 'rp-local', modelProfile: {
      profileVersion: 'rp-local', subjectUserId: 'alice', modelInstanceId: 'model-a',
      modelName: 'test', gatewayUrl, accessToken: 'test',
    } }
    async function start() {
      host = new RuntimeHttpServer({ storageRoot: join(root, 'storage') })
      const { port } = await host.start()
      return async (path, body) => {
        const response = await fetch(`http://127.0.0.1:${port}${path}`, {
          method: body === undefined ? 'GET' : 'POST',
          headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
        })
        const value = await response.json()
        assert.ok(response.ok, JSON.stringify(value))
        return value
      }
    }
    try {
      let post = await start()
      const runtime = await post('/v1/runtimes', spec)
      let path = `/v1/runtimes/${runtime.runtimeId}`
      const workspace = await post(`${path}/workspaces`, { path: project })
      const session = await post(`${path}/sessions`, { sessionId: 'code', presetId: 'code', workspaceId: workspace.workspaceId })
      assert.equal(session.presetId, 'code')
      assert.equal(session.workspaceId, workspace.workspaceId)
      await post(`${path}/sessions/code/send`, { mode: 'prompt', temporalContext: TEMPORAL_CONTEXT,
        content: [{ type: 'text', data: { text: 'Reply LOCAL_CODE_OK' } }] })
      let finished = false
      for (let i = 0; i < 200; i++) {
        const { events } = await post(`${path}/sessions/code/events`)
        if (events.some(e => e.nativeType === 'turn/end')) { finished = true; break }
        await new Promise(resolve => setTimeout(resolve, 50))
      }
      assert.ok(finished, 'Code turn must finish')
      await host.stop()
      post = await start()
      const restored = await post('/v1/runtimes', spec)
      path = `/v1/runtimes/${restored.runtimeId}`
      await post(`${path}/sessions/code/resume`, {})
      const resumed = await post(`${path}/sessions/code`)
      assert.equal(resumed.workspaceId, workspace.workspaceId)
      assert.equal(resumed.presetId, 'code')
    } finally {
      await host?.stop()
    }
  })
  await rm(root, { recursive: true, force: true })
})
