import assert from 'node:assert/strict'
import test from 'node:test'

import { bindDesktopGatewayUrls } from './desktop_gateway_urls'

test('desktop gateway URLs use the configured enterprise backend', () => {
  const profile = bindDesktopGatewayUrls({
    gatewayUrl: 'http://chat-api:8000/internal/dsh/model/generate',
    accessToken: 'model-token',
    toolProfile: {
      gatewayUrl: 'http://chat-api:8000/internal/dsh/tools',
      accessToken: 'tool-token',
    },
    bundleGatewayUrl: 'http://chat-api:8000/internal/dsh/skill-bundles',
    pluginGatewayUrl: 'http://chat-api:8000/internal/dsh/plugin-archives',
  }, 'http://localhost:3000/askai-api')

  assert.equal(profile.gatewayUrl, 'http://localhost:3000/askai-api/internal/dsh/model/generate')
  assert.equal(profile.toolProfile?.gatewayUrl, 'http://localhost:3000/askai-api/internal/dsh/tools')
  assert.equal(profile.bundleGatewayUrl, 'http://localhost:3000/askai-api/internal/dsh/skill-bundles')
  assert.equal(profile.pluginGatewayUrl, 'http://localhost:3000/askai-api/internal/dsh/plugin-archives')
  assert.equal(profile.accessToken, 'model-token')
  assert.equal(profile.toolProfile?.accessToken, 'tool-token')
})

test('desktop gateway URLs preserve a private deployment base path', () => {
  const profile = bindDesktopGatewayUrls({ gatewayUrl: 'http://chat-api/internal', pluginGatewayUrl: 'http://chat-api/internal/dsh/plugin-archives' }, 'https://movo.example.com/company/askai-api/')
  assert.equal(profile.gatewayUrl, 'https://movo.example.com/company/askai-api/internal/dsh/model/generate')
  assert.equal(profile.pluginGatewayUrl, 'https://movo.example.com/company/askai-api/internal/dsh/plugin-archives')
  assert.equal('bundleGatewayUrl' in profile, false)
})
