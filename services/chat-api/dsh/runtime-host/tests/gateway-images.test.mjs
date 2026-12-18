import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { AskaiModelGatewayAdapter } from '../src/askai-model-gateway-plugin.mjs'

test('only confirmed screenshots use references, retry only before dispatch', async t => {
  const bodies = []
  let reads = 0
  let status = 200
  let ack = false
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    bodies.push(JSON.parse(Buffer.concat(chunks)))
    res.writeHead(status, ack ? { 'x-movo-images': 'v1' } : {})
    if (status === 409) res.end('{"error":{"code":"image_cache_miss"}}')
    else if (status === 422) res.end('{"detail":[{"type":"extra_forbidden","loc":["body","imageRefs"]}]}')
    else if (status === 500) res.end('{"error":{"message":"provider failed"}}')
    else res.end('{"type":"text-delta","text":"ok"}\n{"type":"finish"}\n')
    status = 200
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const adapter = new AskaiModelGatewayAdapter({
    gatewayUrl: `http://127.0.0.1:${server.address().port}/generate`, visionEnabled: true,
  }, { async readImage(ref) { reads++; return { ref, data: [1, 2, 3] } } })
  const attachment = { attachmentId: 'sha256:' + 'a'.repeat(64), mediaType: 'image/png' }
  const messages = [{ role: 'tool', content: [{ type: 'image', attachment }] }]
  async function send(sessionId = 's') {
    for await (const _ of adapter.stream({ messages, sessionId })) {}
    return bodies.at(-1).messages[0].content[0].image_url.url
  }
  const url = await send()
  ack = true
  assert.equal(await send(), url)
  assert.equal(await send(), 'movo-image:' + createHash('sha256').update(url).digest('hex'))
  assert.equal(reads, 2)
  assert.equal(await send('other'), url)
  for (const code of [409, 422]) {
    status = code
    const count = bodies.length
    assert.equal(await send(), url)
    assert.equal(bodies.length, count + 2)
    assert.equal(bodies.at(-2).imageRefs, true)
    assert.equal(bodies.at(-1).imageRefs, undefined)
  }
  status = 500
  const count = bodies.length
  await assert.rejects(send(), /provider failed/)
  assert.equal(bodies.length, count + 1)
})
