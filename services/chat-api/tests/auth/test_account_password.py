import asyncio
from functools import wraps
from datetime import datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock
import pytest
from bson import ObjectId
from fastapi import HTTPException
from app.core.end_user_auth import hash_password, verify_password
from app.services.account_password import change_account_password
from app.api.endpoints.account_password import ChangePasswordRequest


def async_test(function):
    @wraps(function)
    def run():
        return asyncio.run(function())
    return run


def setup_account():
    password_hash, salt = hash_password('old-password-123')
    user = {'_id': ObjectId(), 'login_name': 'account-test', 'main_id': 'one', 'source': 'local', 'password_hash': password_hash, 'password_salt': salt}
    collections = {}
    for name in ['end_users', 'admin_accounts', 'end_user_sessions', 'admin_sessions']:
        collections[name] = SimpleNamespace(update_one=AsyncMock(return_value=SimpleNamespace(matched_count=1)), update_many=AsyncMock(), find_one_and_update=AsyncMock(return_value={'password_change_failures': 1}))
    collections['end_users'].find = Mock(return_value=SimpleNamespace(to_list=AsyncMock(return_value=[user])))
    return user, collections


@async_test
async def test_rotates_hashed_credentials_and_revokes_sessions():
    user, db = setup_account()
    await change_account_password(db, user, 'old-password-123', 'new-password-456')
    query, update = db['end_users'].update_one.call_args.args
    assert query['_id'] == user['_id']
    assert query['password_hash'] == user['password_hash']
    values = update['$set']
    assert values['password_hash'] != user['password_hash']
    assert verify_password('new-password-456', values['password_hash'], values['password_salt'])
    assert not verify_password('old-password-123', values['password_hash'], values['password_salt'])
    assert db['end_users'].update_many.call_args.args[0]['password_hash'] == user['password_hash']
    assert db['admin_accounts'].update_many.call_args.args[0]['main_id'] == {'$in': ['one']}
    assert db['end_user_sessions'].update_many.call_args.args[1]['$set']['status'] == 'revoked'
    db['admin_sessions'].update_many.assert_awaited_once()


@async_test
async def test_wrong_password_cannot_modify_credentials_or_sessions():
    user, db = setup_account()
    with pytest.raises(HTTPException) as error:
        await change_account_password(db, user, 'incorrect', 'new-password-456')
    assert error.value.detail == 'current_password_incorrect'
    db['end_users'].update_many.assert_not_awaited()
    db['end_user_sessions'].update_many.assert_not_awaited()


@async_test
async def test_attempt_limit_blocks_even_a_correct_password():
    user, db = setup_account()
    user['password_change_locked_until'] = datetime.utcnow() + timedelta(minutes=1)
    with pytest.raises(HTTPException) as error:
        await change_account_password(db, user, 'old-password-123', 'new-password-456')
    assert error.value.status_code == 429
    db['end_users'].update_one.assert_not_awaited()


@async_test
async def test_fifth_failed_attempt_sets_lock():
    user, db = setup_account()
    db['end_users'].find_one_and_update.return_value = {'password_change_failures': 5}
    with pytest.raises(HTTPException):
        await change_account_password(db, user, 'incorrect', 'new-password-456')
    assert db['end_users'].update_one.call_args.args[1]['$set']['password_change_locked_until'] > datetime.utcnow()


@async_test
async def test_unchanged_external_and_concurrent_credentials_are_rejected():
    user, db = setup_account()
    with pytest.raises(HTTPException) as error:
        await change_account_password(db, user, 'old-password-123', 'old-password-123')
    assert error.value.detail == 'password_unchanged'
    user['source'] = 'sso'
    with pytest.raises(HTTPException) as error:
        await change_account_password(db, user, 'old-password-123', 'new-password-456')
    assert error.value.detail == 'password_change_unavailable'
    user['source'] = 'local'
    db['end_users'].update_one.return_value = SimpleNamespace(matched_count=0)
    with pytest.raises(HTTPException) as error:
        await change_account_password(db, user, 'old-password-123', 'new-password-456')
    assert error.value.detail == 'password_change_conflict'


def test_password_policy_and_length_validation():
    from pydantic import ValidationError
    for password in ['short', 'x' * 129]:
        with pytest.raises(ValidationError):
            ChangePasswordRequest(currentPassword='old', newPassword=password)


@async_test
async def test_sessions_are_revoked_if_linked_account_sync_fails():
    user, db = setup_account()
    db['admin_accounts'].update_many.side_effect = RuntimeError('Synchronization unavailable')
    with pytest.raises(RuntimeError):
        await change_account_password(db, user, 'old-password-123', 'new-password-456')
    db['end_user_sessions'].update_many.assert_awaited_once()
    db['admin_sessions'].update_many.assert_awaited_once()


def test_endpoint_requires_a_session_and_rejects_target_user_ids(monkeypatch):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from app.api.endpoints import account_password as endpoint
    application = FastAPI()
    application.include_router(endpoint.router)
    resolver = AsyncMock(side_effect=HTTPException(401, 'invalid_token'))
    monkeypatch.setattr(endpoint, 'resolve_session_user', resolver)
    with TestClient(application) as client:
        payload = {'currentPassword': 'old-password-123', 'newPassword': 'new-password-456'}
        assert client.post('/auth/password/change', json=payload).status_code == 401
        assert client.post('/auth/password/change', json={**payload, 'userId': 'another-account'}).status_code == 422
