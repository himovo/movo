import assert from 'node:assert/strict'
import test from 'node:test'
import type { SettingsStore } from '../settings/store'
import { DesktopRuntimeProfileClient } from './desktop_profile_client'

for (const localWorkspace of [false, true]) {
  test(`profile request preserves local workspace intent: ${localWorkspace}`, async () => {
    let body: any
    const settings = { get: () => ({ backend_url: 'http://localhost:8000', auth_token: 'test', language: 'en' }) } as SettingsStore
    const fetcher = (async (_url: unknown, init: RequestInit) => {
      body = JSON.parse(String(init.body))
      return new Response(JSON.stringify({ code: 0, data: {
        profile_version: 'rp-local', model_instance_id: 'model',
        model_profile: { gatewayUrl: 'http://localhost/model', accessToken: 'test' },
      } }), { status: 200 })
    }) as typeof fetch
    const client = new DesktopRuntimeProfileClient(settings, fetcher)
    await client.prepare('model', 'rp-old', localWorkspace)
    assert.deepEqual(body, { modelId: 'model', profileVersion: 'rp-old', localWorkspace })
  })
}

test('profile HTTP failure reports status instead of JSON parser errors and can recover', async () => {
  const settings = { get: () => ({ backend_url: 'http://localhost:8000', auth_token: 'test', language: 'en' }) } as SettingsStore
  let attempts = 0
  const client = new DesktopRuntimeProfileClient(settings, (async () => ++attempts === 1
    ? new Response('Internal Server Error', { status: 500 })
    : new Response(JSON.stringify({ code: 0, data: { profile_version: 'rp-recovered', model_instance_id: 'model',
        model_profile: { gatewayUrl: 'http://localhost/model', accessToken: 'fresh' } } }))) as typeof fetch)
  await assert.rejects(client.prepare(), /Runtime Profile request \(500\)/)
  assert.equal(attempts, 1)
  assert.equal((await client.prepare()).profile_version, 'rp-recovered')
})
