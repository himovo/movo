from app.services.department_counts import member_counts


def test_members_in_two_children_are_counted_once_in_parent():
    departments = [{"_id": "root"}, {"_id": "one", "path_ids": ["root"]},
                   {"_id": "two", "path_ids": ["root"]}]
    relations = [{"user_id": "a", "org_id": org} for org in ("one", "two", "missing")]
    relations.append({"user_id": "b", "org_id": "two"})
    assert member_counts(departments, relations) == {"root": 2, "one": 1, "two": 2}
