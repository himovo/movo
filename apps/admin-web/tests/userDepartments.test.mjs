import test from 'node:test';
import assert from 'node:assert/strict';
import { membershipOf, departmentChanges } from '../src/views/organizations/userDepartments.ts';

const row = { primaryDepartmentId: 'team', departmentIds: ['team', 'root'] };

test('profile edits and reordered selections omit membership fields', () => {
  const form = membershipOf(row);
  form.departmentIds.reverse();
  assert.deepEqual(departmentChanges(row, form), {});
  assert.deepEqual(row.departmentIds, ['team', 'root']);
  const scoped = { primaryDepartmentId: 'team', departmentIds: ['team'] };
  assert.deepEqual(departmentChanges(scoped, membershipOf(scoped)), {});
});

test('explicit department changes include the primary and preserve selected departments', () => {
  const form = membershipOf(row);
  form.departmentIds = [];
  assert.deepEqual(departmentChanges(row, form), { primaryDepartmentId: 'team', departmentIds: ['team'] });
  form.primaryDepartmentId = 'root';
  form.departmentIds = ['team'];
  assert.deepEqual(departmentChanges(row, form), { primaryDepartmentId: 'root', departmentIds: ['team', 'root'] });
});
