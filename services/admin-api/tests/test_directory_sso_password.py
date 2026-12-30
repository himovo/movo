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
