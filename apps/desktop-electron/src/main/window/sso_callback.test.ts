import test from 'node:test'
import assert from 'node:assert/strict'
import { ssoCallback } from './sso_callback'

const portal = 'https://portal.example/team/'
const authorize = 'https://id.example/auth?state=bound&redirect_uri=' + encodeURIComponent(portal)
test('matches only the expected portal and one matching state', () => {
  const capture = ssoCallback(authorize, 'bound')
  assert.equal(capture('https://id.example/?code=x&state=bound'), undefined)
  assert.equal(capture(portal + 'other?code=x&state=bound'), undefined)
  for (const field of ['code', 'authCode', 'ticket']) {
    assert.equal(capture(portal + '?' + field + '=x&state=bound'), 'x')
  }
  for (const query of ['state=wrong&code=x', 'code=x', 'state=bound&state=b&code=x', 'error=denied&state=bound']) {
    assert.equal(capture(portal + '?' + query), '')
  }
})
test('refuses unsafe URLs and inconsistent state before opening a window', () => {
  assert.throws(() => ssoCallback(authorize, 'other'))
  assert.throws(() => ssoCallback('file:///auth?state=bound', 'bound'))
  assert.throws(() => ssoCallback('https://id.example/?state=bound&redirect_uri=file:///app', 'bound'))
})
