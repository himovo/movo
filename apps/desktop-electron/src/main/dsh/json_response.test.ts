import assert from 'node:assert/strict'
import test from 'node:test'
import { readJsonResponse } from './json_response'

test('non-JSON failures retain operation/status without exposing raw response content', async () => {
  await assert.rejects(readJsonResponse(new Response('Internal Server Error private-key', { status: 500 }), 'Profile'),
    error => error instanceof Error && error.message.includes('Profile (500)') && !error.message.includes('private-key'))
  await assert.rejects(readJsonResponse(new Response('<html>proxy</html>', { status: 502 }), 'Binding'), /Binding \(502\)/)
  await assert.rejects(readJsonResponse(new Response('', { status: 200 }), 'Runtime'), /invalid JSON/)
  assert.deepEqual(await readJsonResponse(new Response('{"detail":{"code":"denied"}}', { status: 403 }), 'Profile'),
    { detail: { code: 'denied' } })
})
