import assert from 'node:assert/strict'
import test from 'node:test'
import type { Settings } from '../../shared/contracts'
import { accountBoundaryChanged } from './account_boundary'

const original: Settings = {
  service_url: '', server_configured: true, backend_url: 'http://movo.test', agent_ws_url: '',
  user_id: 'employee-x', auth_token: 'token-x', auto_start_agent: true, language: 'zh', timezone: '',
}

test('desktop account boundary clears Code state on user, credential or backend change', () => {
  assert.equal(accountBoundaryChanged(original, { ...original, user_id: 'employee-y' }), true)
  assert.equal(accountBoundaryChanged(original, { ...original, auth_token: 'token-y' }), true)
  assert.equal(accountBoundaryChanged(original, { ...original, backend_url: 'http://other.test' }), true)
  assert.equal(accountBoundaryChanged(original, { ...original, language: 'en' }), false)
})
