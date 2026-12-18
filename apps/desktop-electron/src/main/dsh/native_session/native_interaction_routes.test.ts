import assert from 'node:assert/strict'
import test from 'node:test'
import { NativeTurnCoordinator } from './native_turn_coordinator'
import type { DshRuntimeApiClient } from '../runtime_api_client'

test('native interaction submissions map approved to allowed-once, unwrap questions, and preserve encoded identities', async () => {
  const requests: Array<{ path: string; options?: unknown }> = []
  const coordinator = new NativeTurnCoordinator({
    request: async (path: string, options?: unknown) => {
      requests.push({ path, options })
      if (path.endsWith('/questions')) {
        return {
          questions: [{ id: 'question/b', sessionId: 'session/a', questions: [], createdAt: 1 }],
        }
      }
      return { accepted: true }
    },
  } as unknown as DshRuntimeApiClient)

  const questions = await coordinator.fetchQuestions('runtime', 'session/a')
  assert.equal(Array.isArray(questions), true)
  assert.equal(questions.length, 1)

  const answers = [{ id: 'q1', selected: ['no'] }]
  await coordinator.submitQuestionAnswer('runtime', 'session/a', 'question/b', answers)
  await coordinator.submitApproval('runtime', 'session/a', 'approval/1', 'approved', 'session')
  await coordinator.submitApproval('runtime', 'session/a', 'approval/2', 'rejected', 'once')

  assert.deepEqual(requests, [
    { path: '/v1/runtimes/runtime/sessions/session%2Fa/questions', options: undefined },
    {
      path: '/v1/runtimes/runtime/sessions/session%2Fa/questions/question%2Fb/answer',
      options: { method: 'POST', body: { answers } },
    },
    {
      path: '/v1/runtimes/runtime/sessions/session%2Fa/approvals/approval%2F1/decision',
      options: { method: 'POST', body: { outcome: 'allowed-once', grantScope: 'session' } },
    },
    {
      path: '/v1/runtimes/runtime/sessions/session%2Fa/approvals/approval%2F2/decision',
      options: { method: 'POST', body: { outcome: 'rejected', grantScope: 'once' } },
    },
  ])
})
