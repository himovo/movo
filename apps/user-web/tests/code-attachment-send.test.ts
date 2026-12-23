import assert from 'node:assert/strict'
import { usePaneTurnActions } from '../src/composables/usePaneTurnActions'

const state = { workspace: {}, session: null, error: '' }
const calls: unknown[][] = []
let fail = false
let restored = 0
const actions = usePaneTurnActions({
  codeRuntime: {
    stateFor: () => state,
    send: async (...args: unknown[]) => { calls.push(args); if (fail) throw new Error('failed') },
  },
  chatRuntime: { panes: { value: [] }, sendMessage: () => { throw new Error('must stay local') } },
  canUseCode: () => true,
  authToken: () => '', userId: () => null, mainId: () => '', profile: () => null,
  locale: () => 'en', timezone: () => 'UTC',
} as any)
const image = new File(['image'], 'image.png', { type: 'image/png' })
const document = new File(['report'], 'report.txt', { type: 'text/plain' })
const payload = {
  text: 'Review these', images: [image], documents: [{ file: document, kind: 'document' }],
  knowledgeQaEnabled: false, onRejected: () => { restored++ },
} as any
await actions.send('pane', payload)
assert.deepEqual(calls[0], ['pane', 'Review these', undefined, undefined, [image, document], undefined, undefined])
assert.equal(restored, 0)
fail = true
await actions.send('pane', payload)
assert.equal(restored, 1)
console.log('Code attachments stay local and failed sends restore the draft')

for (const project of [true, false]) {
  const pane = { key: 'history', sessionId: 'one', executionLocation: 'desktop', codeProject: project ? {} : null }
  const historical = { historyId: 'one', workspace: project ? {} : null, approvals: [], restoring: false }
  const trace: string[] = []
  let allow = true
  const runtime = {
    stateFor: () => historical,
    attach: async (key: string, id: string, model: string, prepare: boolean) => {
      trace.push([key, id, model, prepare].join('/'))
      return allow ? { conversation_id: id } : null
    },
    send: async () => trace.push('sent'),
  }
  const idleState = {}
  const continuation = usePaneTurnActions({
    chatRuntime: { panes: { value: [pane] }, sendMessage: () => assert.fail('must stay local') },
    codeRuntime: project ? runtime : { stateFor: () => idleState }, nativeRuntime: project ? undefined : runtime,
    authToken: () => 'token', userId: () => 'user', canUseCode: () => true, canUseNativeDesktop: () => true,
  } as any)
  const next = { ...payload, modelId: 'new', images: [], documents: [], onRejected: () => trace.push('draft') }
  await continuation.send('history', next)
  const pending = continuation.send('history', next)
  continuation.stop('history')
  await pending
  assert.deepEqual(trace.splice(2), ['history/one/new/true', 'draft'])
  allow = false
  await continuation.send('history', next)
  historical.restoring = true
  await continuation.send('history', next)
  assert.deepEqual(trace, ['history/one/new/true', 'sent', 'history/one/new/true', 'draft', 'draft'])
}

const before = calls.length
fail = false
const sending = actions.send('pane', payload)
assert.equal(Reflect.get(state, 'preparingText'), payload.text)
await Promise.all([sending, actions.send('pane', payload)])
assert.equal(calls.length, before + 1)
assert.equal(Reflect.get(state, 'preparingText'), undefined)
