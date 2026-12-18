import assert from 'node:assert/strict'
import test from 'node:test'
import { clearDesktopAuthSession, restoreDesktopAuthToken } from '../src/composables/desktop/desktopAuthSession'
import type { Settings } from '../src/platform/types'

const settings = (overrides: Partial<Settings> = {}): Settings => ({
  service_url: 'https://movo.example.com',
  server_configured: true,
  backend_url: 'https://movo.example.com/askai-api',
  agent_ws_url: '',
  user_id: 'user-1',
  auth_token: 'persisted-token',
  auto_start_agent: false,
  language: 'zh',
  timezone: 'Asia/Shanghai',
  ...overrides,
})

test('restores the desktop token when a new local UI origin has empty storage', () => {
  const values = new Map<string, string>()
  const storage = {
    getItem: (key: string) => values.get(key) || null,
    setItem: (key: string, value: string) => values.set(key, value),
  }

  assert.equal(restoreDesktopAuthToken(settings(), storage, 'auth_token'), 'persisted-token')
  assert.equal(values.get('auth_token'), 'persisted-token')
})

test('does not overwrite a token already stored by the current UI origin', () => {
  const values = new Map([['auth_token', 'current-origin-token']])
  const storage = {
    getItem: (key: string) => values.get(key) || null,
    setItem: (key: string, value: string) => values.set(key, value),
  }

  assert.equal(restoreDesktopAuthToken(settings(), storage, 'auth_token'), 'current-origin-token')
  assert.equal(values.get('auth_token'), 'current-origin-token')
})

test('clears persisted desktop identity on logout', async () => {
  let current = settings()
  const calls: string[] = []
  const bridge = {
    getSettings: async () => current,
    updateSettings: async (next: Settings) => {
      calls.push('update')
      current = next
      return current
    },
  }

  await clearDesktopAuthSession(bridge)

  assert.deepEqual(calls, ['update'])
  assert.equal(current.auth_token, '')
  assert.equal(current.user_id, '')
  assert.equal(current.backend_url, 'https://movo.example.com/askai-api')
})
