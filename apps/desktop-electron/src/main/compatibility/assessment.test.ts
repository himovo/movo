import assert from 'node:assert/strict'
import test from 'node:test'
import { assessCompatibility } from './assessment'

test('release assessment distinguishes alignment, older releases, and unknown versions', () => {
  const desktop = { source_revision: 'revision-a', source_version: 'v2.1.0' }
  assert.equal(assessCompatibility(desktop, { ...desktop }, '0.3.0').level, 'aligned')
  assert.equal(assessCompatibility(desktop, { source_revision: 'revision-b', source_version: 'v2.0.9' }, '0.3.0').level, 'server-older')
  assert.equal(assessCompatibility(desktop, { source_revision: 'revision-c', source_version: 'v2.2.0' }, '0.3.0').level, 'client-older')
  assert.equal(assessCompatibility(desktop, { source_revision: 'revision-d', source_version: '' }, '0.3.0').level, 'unverified')
  assert.equal(assessCompatibility(desktop, null, '0.3.0').level, 'legacy')
})
