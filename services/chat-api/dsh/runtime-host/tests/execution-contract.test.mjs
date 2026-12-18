import assert from 'node:assert/strict'
import test from 'node:test'
import { AskaiToolBridge } from '../src/askai-tool-bridge-plugin.mjs'
import { validateHandoffTarget } from '../src/official-host/compaction-config.mjs'

test('invalid target is rejected before model selection', async () => {
  const agent = { model: { current: () => ({ provider: 'p', model: 'old' }) } }
  const ctx = { llm: { resolveModelInfo: async () => ({ context: { contextWindow: 8192 } }) } }
  const target = { provider: 'p', model: 'new' }
  await assert.rejects(validateHandoffTarget(ctx, agent, { ...target, maxTokens: 6400 }), /MODEL_CONTEXT_INVALID/)
  await validateHandoffTarget(ctx, agent, { ...target, maxTokens: 4096 })
})

test('strict scripts never inherit a previously invoked skill', async () => {
  let tool
  const calls = []
  const ctx = { tools: { register(spec) { tool = spec; return () => {} } }, on: () => () => {} }
  const input_schema = { type: 'object', required: ['environment'], properties: { environment: { type: 'string' } } }
  const bridge = new AskaiToolBridge(ctx, {
    tools: [{ name: 'run_script', input_schema, timeout_ms: 1000 }],
    profileVersion: 'v', gatewayUrl: 'http://gateway.test', accessToken: 'test',
  }, {
    skillInvocations: { current: () => 'slides' },
    requestJson: async (_, body) => { calls.push(body); return { ok: true, payload: { result: {} } } },
  })
  const exec = { agent: { id: 's' }, callId: 'test' }
  await assert.rejects(tool.execute({}, exec), /environment/)
  await tool.execute({ environment: 'default' }, exec)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].arguments.environment, 'default')
  assert.equal(calls[0].currentSkillName, '')
  bridge.dispose()
})
