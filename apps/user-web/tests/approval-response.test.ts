import assert from 'node:assert/strict'
import test from 'node:test'
import { startChatStream, ChatStreamHttpError } from '../src/composables/useChatStream'
import { registerApiErrorPresenter } from '../src/api/errorPresentation'

for (const status of [202, 409]) {
  test('pending approval preserves conversation and does not consume NDJSON ' + status, async () => {
    const original = globalThis.fetch
    registerApiErrorPresenter(() => ({ title: 'Pending', message: 'Awaiting approval', disposition: 'deferred' }))
    try {
      globalThis.fetch = async (_, options) => {
        assert.equal(new Headers(options?.headers).get('X-Approval-Response'), 'accepted')
        return Response.json({ detail: { code: 'automation_pending', instanceId: 'i', conversationId: 'c' } }, { status })
      }
      const handle = startChatStream({ messages: [] }, () => assert.fail('unexpected execution'))
      await assert.rejects(handle.done, (e: ChatStreamHttpError) =>
        e instanceof ChatStreamHttpError && e.status === status && e.disposition === 'deferred'
          && e.code === 'automation_pending' && e.message === 'Awaiting approval')
      await handle.ready
      assert.equal(handle.sessionId, 'c')
    } finally {
      globalThis.fetch = original
      registerApiErrorPresenter(() => undefined)
    }
  })
}
