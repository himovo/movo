import assert from 'node:assert/strict'
import test from 'node:test'
import type { SettingsStore } from './store'
import type { Settings } from '../../shared/contracts'
import { useDevelopmentBackend } from './development_backend'

test('desktop development backend follows the local UI backend', async () => {
  let current = { backend_url: 'http://remote.example/api', service_url: 'http://remote.example', server_configured: true } as Settings
  const settings = {
    get: () => current,
    update: async (next: Settings) => { current = next; return next },
  } as SettingsStore
  await useDevelopmentBackend(settings, 'http://127.0.0.1:3000', 'http://127.0.0.1:8000/')
  assert.equal(current.backend_url, 'http://127.0.0.1:8000')
  assert.equal(current.service_url, 'http://127.0.0.1:3000')
})

test('desktop development backend can use a remote service while the UI stays local', async () => {
  let current = {
    backend_url: 'http://service.example.test:3000/askai-api',
    service_url: 'http://127.0.0.1:3011',
    server_configured: true,
  } as Settings
  const settings = {
    get: () => current,
    update: async (next: Settings) => { current = next; return next },
  } as SettingsStore
  await useDevelopmentBackend(settings, current.service_url, current.backend_url, 'http://service.example.test:3000/')
  assert.equal(current.service_url, 'http://service.example.test:3000')
  assert.equal(current.backend_url, 'http://service.example.test:3000/askai-api')
})
