"""Separate authorization reads from optional activity writes."""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from bson import ObjectId
from fastapi import HTTPException
from pymongo.errors import NetworkTimeout

from app.services import end_user_session as auth
from app.services.end_user_session_activity import record_session_activity


@pytest.fixture
def anyio_backend():
    return 'asyncio'


@pytest.fixture
def identity(monkeypatch):
    session = {'_id': 'session', 'user_id': str(ObjectId()), 'main_id': 'tenant',
               'status': 'active', 'expires_at': datetime.utcnow() + timedelta(hours=1),
               'last_seen_at': datetime.utcnow() - timedelta(minutes=2)}
    user = {'_id': ObjectId(session['user_id']), 'status': 'active', 'main_id': 'tenant'}
    sessions = SimpleNamespace(find_one=AsyncMock(return_value=session), update_one=AsyncMock())
    users = SimpleNamespace(find_one=AsyncMock(return_value=user))
    db = {'end_user_sessions': sessions, 'end_users': users}
    monkeypatch.setattr(auth, 'get_db', lambda: db)
    monkeypatch.setattr(auth, 'get_settings', lambda: SimpleNamespace(END_USER_AUTH_SECRET='test'))
    monkeypatch.setattr(auth, 'parse_and_verify_session_token', lambda *_: 'token-id')
    return db, session, user


@pytest.mark.anyio
async def test_activity_write_timeout_does_not_reject_valid_identity(identity):
    db, session, user = identity
    db['end_user_sessions'].update_one.side_effect = NetworkTimeout('test activity write timeout')
    result = await auth.resolve_session_user('Bearer valid-test-token')
    assert result == {'session': session, 'user': user, 'main_id': 'tenant'}
    db['end_user_sessions'].find_one.assert_awaited_once_with({'token_id': 'token-id', 'status': 'active'})
    db['end_users'].find_one.assert_awaited_once()


@pytest.mark.anyio
async def test_recent_activity_skips_write_but_still_checks_identity(identity):
    db, session, _ = identity
    session['last_seen_at'] = datetime.now(timezone.utc)
    await auth.resolve_session_user('Bearer valid-test-token')
    db['end_user_sessions'].update_one.assert_not_awaited()
    db['end_user_sessions'].find_one.assert_awaited_once()
    db['end_users'].find_one.assert_awaited_once()


@pytest.mark.anyio
async def test_activity_write_is_active_only_and_monotonic(identity):
    db, session, _ = identity
    now = datetime.utcnow()
    await record_session_activity(db, session, now)
    db['end_user_sessions'].update_one.assert_awaited_once_with(
        {'_id': 'session', 'status': 'active'},
        {'$max': {'last_seen_at': now, 'updated_at': now}},
    )


@pytest.mark.anyio
@pytest.mark.parametrize('missing', ['session', 'user'])
async def test_activity_handling_cannot_authorize_revoked_session_or_disabled_user(identity, missing):
    db, _, _ = identity
    db['end_user_sessions' if missing == 'session' else 'end_users'].find_one.return_value = None
    with pytest.raises(HTTPException) as denied:
        await auth.resolve_session_user('Bearer valid-test-token')
    assert denied.value.status_code == 401
    db['end_user_sessions'].update_one.assert_not_awaited()


@pytest.mark.anyio
async def test_authorization_read_failure_is_not_swallowed(identity):
    db, _, _ = identity
    db['end_user_sessions'].find_one.side_effect = NetworkTimeout('test authorization read timeout')
    with pytest.raises(NetworkTimeout):
        await auth.resolve_session_user('Bearer valid-test-token')
    db['end_user_sessions'].update_one.assert_not_awaited()


@pytest.mark.anyio
async def test_expired_session_is_denied_before_activity_recording(identity):
    db, session, _ = identity
    session['expires_at'] = datetime.utcnow() - timedelta(seconds=1)
    with pytest.raises(HTTPException) as denied:
        await auth.resolve_session_user('Bearer valid-test-token')
    assert denied.value.status_code == 401
    assert denied.value.detail == 'session_expired'
    db['end_users'].find_one.assert_not_awaited()
    assert '$set' in db['end_user_sessions'].update_one.await_args.args[1]
