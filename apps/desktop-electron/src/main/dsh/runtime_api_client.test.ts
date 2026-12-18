import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'
import { DshRuntimeApiClient } from './runtime_api_client'

test('runtime startup can outwait the normal request budget without removing timeouts', async () => {
  const server = createServer((_req, res) => {
    setTimeout(() => { res.writeHead(200); res.end('{"ready":true}') }, 60)
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const client = new DshRuntimeApiClient(() => ({
    baseUrl: `http://127.0.0.1:${address.port}`, authToken: 'test',
    kernelVersion: 'test', protocolVersion: 'test', generation: 1,
  }))
  try {
    await assert.rejects(client.request('/v1/runtimes', { timeoutMs: 10 }), /timed out after 0.01 seconds/)
    assert.deepEqual(await client.request('/v1/runtimes', { timeoutMs: 1000 }), { ready: true })
  } finally {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
})
