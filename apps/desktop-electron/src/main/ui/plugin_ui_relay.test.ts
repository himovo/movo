import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { WebSocket, WebSocketServer } from 'ws'
import { PluginUiRelay } from './plugin_ui_relay'
import type { SettingsStore } from '../settings/store'

test('desktop relay keeps the ticket on a same-site origin and rejects unrelated targets', async () => {
  const upstream = createServer((request, response) => {
    if (request.url?.startsWith('/launch?ticket=valid')) {
      response.writeHead(303, {
        location: '/',
        'set-cookie': 'movo_plugin_ui=valid; Path=/; SameSite=Strict; Secure; HttpOnly',
      }).end()
      return
    }
    if (request.headers.cookie !== 'movo_plugin_ui=valid') {
      response.writeHead(403).end('plugin_ui_ticket_invalid')
      return
    }
    response.writeHead(200, { 'content-type': 'text/plain' }).end(request.headers.origin || 'ready')
  })
  await new Promise<void>(resolve => upstream.listen(0, '127.0.0.1', resolve))
  const address = upstream.address()
  if (!address || typeof address === 'string') throw new Error('Missing test server port')
  const remote = `http://127.0.0.1:${address.port}`
  const relay = new PluginUiRelay({ get: () => ({ backend_url: 'http://127.0.0.1:3001/askai-api' }) } as SettingsStore)
  try {
    await relay.start('http://127.0.0.1:3000')
    assert.throws(() => relay.register('http://example.com/launch?ticket=valid'))
    const launch = relay.register(`${remote}/launch?ticket=valid`)
    const first = await fetch(launch, { redirect: 'manual' })
    assert.equal(first.status, 303)
    assert.equal(first.headers.get('location'), '/')
    assert.match(first.headers.get('set-cookie') || '', /SameSite=Strict/)
    assert.doesNotMatch(first.headers.get('set-cookie') || '', /; Secure/)
    const unauthenticated = await fetch(new URL('/', launch))
    assert.equal(unauthenticated.status, 403)
    const cookie = first.headers.get('set-cookie')?.split(';')[0]
    const next = await fetch(new URL('/', launch), { headers: { cookie: cookie || '' } })
    assert.equal(next.status, 200)
    assert.equal(await next.text(), 'ready')
  } finally {
    await relay.close()
    upstream.closeAllConnections()
    await new Promise<void>(resolve => upstream.close(() => resolve()))
  }
})

test('desktop relay forwards an authorized plugin socket with the remote origin', async () => {
  const upstream = createServer()
  const sockets = new WebSocketServer({ server: upstream, path: '/api/remote.mux' })
  let receivedOrigin = ''
  sockets.on('connection', (socket, request) => {
    receivedOrigin = request.headers.origin || ''
    socket.send('connected')
  })
  await new Promise<void>(resolve => upstream.listen(0, '127.0.0.1', resolve))
  const address = upstream.address()
  if (!address || typeof address === 'string') throw new Error('Missing test server port')
  const remote = `http://127.0.0.1:${address.port}`
  const relay = new PluginUiRelay({ get: () => ({ backend_url: 'http://127.0.0.1:3001/askai-api' }) } as SettingsStore)
  try {
    await relay.start('http://127.0.0.1:3000')
    const launch = relay.register(`${remote}/launch?ticket=valid`)
    const local = new URL(launch)
    const socket = new WebSocket(`ws://${local.host}/api/remote.mux`, { origin: local.origin })
    const message = await new Promise<string>((resolve, reject) => {
      socket.once('message', data => resolve(String(data)))
      socket.once('error', reject)
    })
    assert.equal(message, 'connected')
    assert.equal(receivedOrigin, remote)
    socket.close()
    await new Promise<void>(resolve => socket.once('close', () => resolve()))
  } finally {
    await relay.close()
    await new Promise<void>(resolve => sockets.close(() => resolve()))
    upstream.closeAllConnections()
    await new Promise<void>(resolve => upstream.close(() => resolve()))
  }
})
