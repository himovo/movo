import assert from 'node:assert/strict'
import test from 'node:test'
import { codePermissionProfile, DEFAULT_CUSTOM_CONFIG, parseCustomCodeConfig } from './code_permission_profile'

test('Code permission modes resolve to distinct native policies', () => {
  assert.deepEqual(codePermissionProfile('ask'), { permissionPreset: 'workspace-write', approvalPolicy: 'ask', approvalReviewer: 'user' })
  assert.deepEqual(codePermissionProfile('auto'), { permissionPreset: 'workspace-write', approvalPolicy: 'ask', approvalReviewer: 'auto_review' })
  assert.deepEqual(codePermissionProfile('full'), { permissionPreset: 'danger-full-access', approvalPolicy: 'never', approvalReviewer: 'user' })
})

test('custom config accepts only supported settings and fails closed', () => {
  assert.deepEqual(codePermissionProfile('custom', DEFAULT_CUSTOM_CONFIG), codePermissionProfile('ask'))
  assert.deepEqual(parseCustomCodeConfig('sandbox_mode = "read-only"\napproval_policy = "never"\napproval_reviewer = "user"'), {
    permissionPreset: 'read-only', approvalPolicy: 'never', approvalReviewer: 'user',
  })
  assert.deepEqual(parseCustomCodeConfig('sandbox_mode = "workspace-write"\napproval_policy = "ask"\napproval_reviewer = "auto_review"'), {
    permissionPreset: 'workspace-write', approvalPolicy: 'ask', approvalReviewer: 'auto_review',
  })
  assert.throws(() => parseCustomCodeConfig('sandbox_mode = "danger-full-access"\napproval_policy = "ask"\napproval_reviewer = "auto_review"'))
  assert.throws(() => parseCustomCodeConfig(`${DEFAULT_CUSTOM_CONFIG}\nnetwork_access = true`))
  assert.throws(() => parseCustomCodeConfig('sandbox_mode = "workspace-write"'))
})
