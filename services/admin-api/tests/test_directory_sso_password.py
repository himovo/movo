import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock

from bson import ObjectId
import pytest

from app.api.routes import directory


@pytest.mark.parametrize('binding', ['same', 'reassigned'])
def test_directory_edits_preserve_password_only_for_same_identity(monkeypatch, binding):
    existing = {'source': 'wecom', 'source_user_id': 'same', 'password_hash': 'digest', 'password_salt': 'salt'}
    users = SimpleNamespace(find_one=AsyncMock(return_value=existing), update_one=AsyncMock())
    monkeypatch.setattr(directory, 'get_db', lambda: {directory.USER_COLLECTION: users})
    for fn in ('_validate_departments', '_upsert_user_relations', '_write_audit'):
        monkeypatch.setattr(directory, fn, AsyncMock())
    monkeypatch.setattr(directory, 'PositionRoleService', lambda: SimpleNamespace(
        validate_roles=AsyncMock(), repository=AsyncMock()))
    payload = directory.UserUpdatePayload(
        name='Employee', mobile='123456789', email='test@example.org', source='wecom',
        sourceUserId=binding, primaryDepartmentId='dep', roleIds=['staff'], primaryRoleId='staff',
    )
    asyncio.run(directory.update_user(str(ObjectId()), payload, {'main_id': 'one'}))
    update = users.update_one.call_args.args[1]
    for key in ('login_name', 'password_hash', 'password_salt'):
        assert key not in update['$set']
        assert (key in update.get('$unset', {})) == (binding == 'reassigned')


def test_profile_only_keeps_assignments(monkeypatch):
    users = SimpleNamespace(find_one=AsyncMock(return_value={'source': 'wecom','source_user_id':'same'}), update_one=AsyncMock())
    monkeypatch.setattr(directory, 'get_db', lambda: {directory.USER_COLLECTION: users})
    for fn in ('_validate_departments', '_upsert_user_relations', '_write_audit'):
        monkeypatch.setattr(directory, fn, AsyncMock())
    service = SimpleNamespace(validate_roles=AsyncMock(), repository=AsyncMock())
    monkeypatch.setattr(directory, 'PositionRoleService', lambda: service)
    payload = directory.UserUpdatePayload(name='Employee', mobile='123456789', email='test@example.org',
        source='wecom', sourceUserId='same', primaryDepartmentId='dep')
    asyncio.run(directory.update_user(str(ObjectId()), payload, {'main_id':'one'}))
    users.update_one.assert_awaited_once()
    service.repository.replace_user_roles.assert_not_awaited()
    service.repository.audit.assert_not_awaited()
    directory._upsert_user_relations.assert_awaited_once()


def test_profile_edit_omits_department_writes(monkeypatch):
    existing = {"source": "wecom", "primary_org_id": "team"}
    users = SimpleNamespace(find_one=AsyncMock(return_value=existing), update_one=AsyncMock())
    monkeypatch.setattr(directory, "get_db", lambda: {directory.USER_COLLECTION: users})
    for fn in ("_validate_departments", "_upsert_user_relations", "_write_audit", "PositionRoleService"):
        monkeypatch.setattr(directory, fn, AsyncMock() if fn != "PositionRoleService" else SimpleNamespace)
    payload = directory.UserUpdatePayload(name="Updated", mobile="123456789", email="test@example.org",
                                          source="wecom")
    asyncio.run(directory.update_user(str(ObjectId()), payload, {"main_id": "one"}))
    changes = users.update_one.call_args.args[1]["$set"]
    assert changes["name"] == "Updated"
    assert "primary_org_id" not in changes
    directory._upsert_user_relations.assert_not_awaited()
    directory._validate_departments.assert_not_awaited()


def test_membership_list_omits_hidden_departments():
    rows = [{"user_id": "u", "org_id": "team", "is_primary": True},
            {"user_id": "u", "org_id": "root"}]
    assert directory.visible_memberships(rows, {"team"}) == ({"u": "team"}, {"u": ["team"]})
    assert directory.visible_memberships(rows, {"team", "root"})[1]["u"] == ["team", "root"]


def test_partial_assignment_fails_before_profile_write(monkeypatch):
    users = SimpleNamespace(find_one=AsyncMock(return_value={}), update_one=AsyncMock())
    monkeypatch.setattr(directory, "get_db", lambda: {directory.USER_COLLECTION: users})
    payload = directory.UserUpdatePayload(name="Updated", mobile="123456789",
                                          email="test@example.org", departmentIds=["extra"])
    with pytest.raises(directory.HTTPException) as error:
        asyncio.run(directory.update_user(str(ObjectId()), payload, {"main_id": "one"}))
    assert error.value.status_code == 422
    users.update_one.assert_not_awaited()


def test_rename_is_strict_and_preserves_other_fields(monkeypatch):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    users = SimpleNamespace(find_one=AsyncMock(return_value={"source": "wecom"}), update_one=AsyncMock())
    monkeypatch.setattr(directory, "get_db", lambda: {directory.USER_COLLECTION: users})
    monkeypatch.setattr(directory, "_write_audit", AsyncMock())
    app = FastAPI()
    app.include_router(directory.router)
    app.dependency_overrides[directory.get_current_admin_user] = lambda: {"main_id": "one"}
    url = f"/users/{ObjectId()}"
    with TestClient(app) as client:
        for invalid in ({"name": " "}, {"name": "New", "roleIds": ["admin"]}, {"name": "New", "departmentIds": []}):
            assert client.put(url, json=invalid).status_code == 422
        assert client.put(url, json={"name": " New "}).status_code == 200
    users.update_one.assert_awaited_once()
    changes = users.update_one.call_args.args[1]["$set"]
    assert set(changes) == {"name", "updated_at"}
    assert changes["name"] == "New"
    directory._write_audit.assert_awaited_once()
