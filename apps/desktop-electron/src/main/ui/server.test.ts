import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { SettingsStore } from '../settings/store'
import { UiServer } from './server'

test('serves JavaScript modules with an ES module compatible MIME type', async () => {
  const root = await mkdtemp(join(tmpdir(), 'movo-ui-server-'))
  const modulePath = join(root, 'pdf.worker.min.mjs')
  await writeFile(modulePath, 'export const worker = true\n')

  const settings = { get: () => ({ backend_url: '' }) } as unknown as SettingsStore
  const server = new UiServer(root, settings)

  try {
    const origin = await server.start()
    const response = await fetch(`${origin}/pdf.worker.min.mjs`)

    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), 'text/javascript')
    assert.equal(await response.text(), 'export const worker = true\n')
  } finally {
    await server.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('closes promptly while a proxied event stream is active', async () => {
  const root = await mkdtemp(join(tmpdir(), 'movo-ui-server-'))
  const upstream = createServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    response.write('data: ready\n\n')
  })
  await new Promise<void>(resolve => upstream.listen(0, '127.0.0.1', resolve))
  const address = upstream.address()
  if (!address || typeof address === 'string') throw new Error('No upstream port')
  const settings = { get: () => ({ backend_url: `http://127.0.0.1:${address.port}` }) } as unknown as SettingsStore
  const server = new UiServer(root, settings)
  const controller = new AbortController()
  let closing: Promise<void> | undefined
  try {
    const origin = await server.start()
    const response = await fetch(`${origin}/askai-api/events`, { signal: controller.signal })
    assert.equal(response.status, 200)
    await response.body?.getReader().read()

    closing = server.close()
    await Promise.race([
      closing,
      new Promise<never>((_resolve, reject) => setTimeout(() => reject(new Error('UI server close timed out')), 1_000)),
    ])
  } finally {
    controller.abort()
    await (closing || server.close())
    upstream.closeAllConnections()
    await new Promise<void>(resolve => upstream.close(() => resolve()))
    await rm(root, { recursive: true, force: true })
  }
})
