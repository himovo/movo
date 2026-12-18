import assert from 'node:assert/strict'
import { failureMessageKey } from '../src/features/execution-v3/domain/failureMessage'

assert.equal(
  failureMessageKey('DSH Runtime Host rejected the request: session "dsh-8bcdcfd7-f940-4f26-9bdf-2327c222184b" not found'),
  'execution.v3.failed_session_missing',
)
assert.equal(failureMessageKey('fetch failed'), 'execution.v3.failed_network')
assert.equal(failureMessageKey('model returned 429'), null)

assert.equal(failureMessageKey('MODEL_SWITCH_COMPACTION_FAILED'), 'execution.v3.model_switch_failed')
assert.equal(failureMessageKey('insufficient_quota'), 'execution.v3.provider_quota')
assert.equal(failureMessageKey('script plugin failed: SCRIPT_EXECUTION_TIMEOUT: Script timed out'), 'execution.v3.script_timeout')

for (const error of ['connect ECONNREFUSED 172.20.0.9:8000', 'read ECONNRESET', 'Error: socket hang up', 'SERVICE_CONNECTION_FAILED']) {
  assert.equal(failureMessageKey(error), 'execution.v3.service_connection_failed')
}
