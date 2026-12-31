type Membership = { primaryDepartmentId: string; departmentIds?: string[] };

export function membershipOf({ primaryDepartmentId, departmentIds }: Membership) {
  const ids = new Set(departmentIds);
  if (primaryDepartmentId) ids.add(primaryDepartmentId);
  return { primaryDepartmentId, departmentIds: [...ids] };
}

export function departmentChanges(original: Membership, form: Membership) {
  const before = membershipOf(original);
  const after = membershipOf(form);
  const ids = new Set(before.departmentIds);
  if (before.primaryDepartmentId === after.primaryDepartmentId &&
      ids.size === after.departmentIds.length && after.departmentIds.every(id => ids.has(id))) {
    return {};
  }
  return after;
}
