import assert from 'node:assert/strict'
import test from 'node:test'
import { jsonSchemaToTs } from '@deepseek-ai/dsh-tool-registry-ptc'
import { buildAskaiHostOverlay } from '../src/official-host/overlay.mjs'
import { toolParameterSchema } from '../src/tool-parameter-schema.mjs'
import { validateDescriptorArguments } from '../src/askai-tool-bridge-plugin.mjs'
import { AskaiModelGatewayAdapter } from '../src/askai-model-gateway-plugin.mjs'
import { withModelServer, modelProfile, requestBody, ndjson } from './support/runtime-admission.mjs'

test('preserve upstream web settings when selecting enterprise search', () => {
  const base = { id: 'web', config: { fetchProvider: 'http' } }
  const web = profilePatches => buildAskaiHostOverlay({
    storageRoot: '.', askaiPresetRoot: '.', webSearchProvider: 'enterprise', profilePatches,
  }).find(row => row.id === 'web').config
  assert.deepEqual(web([{ insert: [base] }]), { searchProvider: 'enterprise', fetchProvider: 'http' })
  const custom = { fetchProvider: 'custom', anotherOption: 42 }
  assert.deepEqual(web([{ insert: [base] }, { id: 'web', config: custom }]), { ...custom, searchProvider: 'enterprise' })
  assert.equal(base.config.searchProvider, undefined)
})

test('model sees constrained tool fields without changing execution schema', () => {
  const schema = {
    type: 'object', additionalProperties: false, required: ['environment', 'delivery_scope'],
    properties: {
      environment: { type: 'string', minLength: 1, description: 'Execution environment' },
      delivery_scope: { type: 'string', enum: ['final', 'intermediate'] },
      files: { type: 'array', items: { type: 'object', properties: { minimum: { type: 'integer', minimum: 0 } } } },
    },
  }
  const original = structuredClone(schema)
  const projected = toolParameterSchema(schema)
  const signature = jsonSchemaToTs(projected)
  assert.match(signature, /environment: string/)
  assert.match(signature, /delivery_scope:/)
  assert.match(signature, /minimum\?: number/)
  assert.deepEqual(schema, original)
  assert.ok(validateDescriptorArguments({input_schema: schema}, {objective:'wrong'}).length)
  const standard = { type: 'string' }
  assert.equal(toolParameterSchema(standard), standard)
})

test('repeated images preserve tool replies without injecting extra messages', async () => {
  let sent
  await withModelServer(async (req, res) => {
    sent = await requestBody(req)
    ndjson(res, [{type:'text-delta', text:'done'}, {type:'finish', reason:{kind:'stop'}}])
  }, async base => {
    const adapter = new AskaiModelGatewayAdapter(modelProfile(base, { visionEnabled: true }), {
      readImage: async ref => ({ ref, data: [1, 2, 3] }),
    })
    const attachment = { attachmentId: 'sha256:' + 'a'.repeat(64), mediaType: 'image/png' }
    const messages = ['a', 'b', 'c'].flatMap(id => [
      { role: 'assistant', content: [{ type: 'tool-call', name: 'inspect', id, arguments: '{}' }] },
      { role: 'tool', toolCallId: id, content: [{ type: 'image', attachment }] },
    ])
    for await (const _ of adapter.stream({ messages, sessionId: 'test' })) {}
    assert.equal(messages.length, 6)
    assert.equal(sent.messages.length, 6)
    assert.equal(sent.messages[5].toolCallId, 'c')
    assert.equal(sent.messages[5].content[0].type, 'image_url')
  })
})
