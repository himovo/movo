import { strict as assert } from 'node:assert'
import test from 'node:test'
import { exhaustedScope } from '../src/composables/quotaScope'

test('quota notices distinguish the limiting pool', () => {
  const member = { spaceType: 'enterprise', orgRemainingPoints: 100 }
  assert.equal(exhaustedScope({ spaceType: 'personal' }), 'personal')
  assert.equal(exhaustedScope(member), 'member')
  assert.equal(exhaustedScope({ ...member, departmentQuota: { remainingTokens: 0 } }), 'department')
  assert.equal(exhaustedScope({ ...member, orgRemainingPoints: 0 }), 'enterprise')
})
