def member_counts(departments, relations):
    ancestors = {str(row["_id"]): {str(row["_id"]), *map(str, row.get("path_ids") or [])}
                 for row in departments}
    members = {key: set() for key in ancestors}
    for row in relations:
        user = str(row.get("user_id") or "")
        if user:
            for key in ancestors.get(str(row.get("org_id")), ()):
                if key in members:
                    members[key].add(user)
    return {key: len(users) for key, users in members.items()}


def visible_memberships(relations, departments):
    primary, memberships = {}, {}
    for relation in relations:
        user = str(relation.get("user_id") or "")
        department = str(relation.get("org_id") or "")
        if relation.get("is_primary"):
            primary[user] = department
        if department in departments:
            memberships.setdefault(user, []).append(department)
    return primary, memberships
