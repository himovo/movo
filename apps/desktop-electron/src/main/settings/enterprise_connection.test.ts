import test from 'node:test'
import assert from 'node:assert/strict'
import { connectEnterpriseServer } from './enterprise_connection'
import type { SettingsStore } from './store'

test('connection failures expose only stable codes before settings writes', async () => {
  const settings = {} as SettingsStore
  const url = 'https://example.test'
  await assert.rejects(connectEnterpriseServer('', settings), /MOVO_ADDRESS_INVALID/)
  await assert.rejects(connectEnterpriseServer(url, settings, async () => { throw Error('private') }),
    { message: 'MOVO_CONNECTION_FAILED' })
  await assert.rejects(connectEnterpriseServer(url, settings, async () => new Response('invalid')), /MOVO_SERVICE_INVALID/)
  await assert.rejects(connectEnterpriseServer(url, settings, async () => Response.json({ completed: false })), /MOVO_SETUP_REQUIRED/)
})
