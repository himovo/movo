import assert from 'node:assert/strict'
import test from 'node:test'
import { agentWebSocketUrl, enterpriseEndpoints } from './server_address'

test('derives enterprise endpoints from a public deployment address', () => {
  assert.deepEqual(enterpriseEndpoints('https://movo.example.com/'), {
    service_url: 'https://movo.example.com',
    backend_url: 'https://movo.example.com/askai-api',
    agent_ws_url: 'wss://movo.example.com/askai-api/api/agent/connect',
    setup_status_url: 'https://movo.example.com/admin-api/api/setup/status',
  })
})

test('derives the browser agent socket from the same backend route', () => {
  assert.equal(
    agentWebSocketUrl('http://127.0.0.1:3000/askai-api'),
    'ws://127.0.0.1:3000/askai-api/api/agent/connect',
  )
  assert.equal(
    agentWebSocketUrl('https://company.example.com/movo/askai-api/'),
    'wss://company.example.com/movo/askai-api/api/agent/connect',
  )
})

test('supports a reverse-proxy path and removes pasted setup paths', () => {
  assert.equal(
    enterpriseEndpoints('https://company.example.com/movo/admin/setup').service_url,
    'https://company.example.com/movo',
  )
  assert.equal(enterpriseEndpoints('localhost:3000').service_url, 'http://localhost:3000')
})

test('rejects unsafe or ambiguous values', () => {
  assert.throws(() => enterpriseEndpoints('ftp://example.com'), /HTTP or HTTPS/)
  assert.throws(() => enterpriseEndpoints('https://user:pass@example.com'), /credentials/)
  assert.throws(() => enterpriseEndpoints('https://example.com?tenant=a'), /query parameters/)
})
