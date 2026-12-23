import asyncio
from datetime import datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from bson import ObjectId
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.endpoints import account_password, auth
from app.services import end_user_session

mongomock = pytest.importorskip('mongomock')


@pytest.fixture
def account(monkeypatch):
    raw = mongomock.MongoClient().enrollment
    db = {}
    for name in ('end_users', 'end_user_sessions', 'identity_connector_policies', 'user_identities',
                 'admin_accounts', 'identity_connectors', 'connector_oauth_states'):
        collection = raw[name]
        db[name] = SimpleNamespace(**{
            method: AsyncMock(wraps=getattr(collection, method))
            for method in ('find_one', 'insert_one', 'update_many', 'update_one', 'find_one_and_update', 'find_one_and_delete')
        })
    db['end_users'].find = lambda query: SimpleNamespace(
        to_list=AsyncMock(return_value=list(raw.end_users.find(query))))
    for module in (auth, account_password, end_user_session):
        monkeypatch.setattr(module, 'get_db', lambda: db)
    monkeypatch.setattr(auth, '_profile_with_policy', AsyncMock(return_value={}))
    user = {'_id': ObjectId(), 'source': 'wecom', 'main_id': 'one', 'status': 'active'}
    raw.end_users.insert_one(user)
    raw.user_identities.insert_one({'user_id': str(user['_id']), 'connector_id': 'c', 'main_id': 'one',
                                    'bind_status': 'bound', 'provider': 'wecom', 'provider_user_id': 'external-one'})
    raw.identity_connectors.insert_one({'_id': 'c', 'provider': 'wecom', 'main_id': 'one',
                                        'enabled': True, 'sso': {'enabled': True}})
    session = asyncio.run(auth._create_session(user, [], sso_connector_id='c'))
    app = FastAPI()
    app.include_router(account_password.router)
    with TestClient(app, headers={'Authorization': 'Bearer ' + session['token']}) as client:
        yield raw, user, client


@pytest.mark.parametrize('identity', [{}, {'email': 'person@example.org'}, {'login_name': 'employee'}])
def test_enrollment_and_rotation(account, identity):
    raw, user, client = account
    raw.end_users.update_one(user, {'$set': {**identity, 'name': 'Employee'}})
    other = raw.end_users.insert_one({'main_id': 'two', 'status': 'active', **identity}).inserted_id
    status = client.get('/auth/password/status').json()['data']
    assert status['mode'] == 'setup'
    assert status['chooseLogin'] == ('login_name' not in identity)
    login = status['login'] if not status['chooseLogin'] else 'my.account'
    url = '/auth/password/setup'
    payload = {'newPassword': 'first-password', 'loginName': login}
    assert client.post(url, json={**payload, 'userId': str(other)}).status_code == 422
    assert client.post(url, json={'newPassword': 'short'}).status_code == 422
    result = client.post(url, json=payload)
    assert result.status_code == 200
    assert result.json()['data']['login'] == login
    assert client.post(url, json=payload).status_code == 401
    assert 'password_hash' not in raw.end_users.find_one({'_id': other})
    rows = asyncio.run(auth._find_verified_users(login, 'first-password', None))
    assert len(rows) == 1 and rows[0]['source'] == 'wecom'
    session = asyncio.run(auth._create_session(rows[0], []))
    client.headers['Authorization'] = 'Bearer ' + session['token']
    assert client.get('/auth/password/status').json()['data']['mode'] == 'change'
    assert client.post(url, json=payload).status_code == 409
    change = '/auth/password/change'
    assert client.post(change, json={'newPassword': 'second-password'}).status_code == 422
    assert client.post(change, json={'currentPassword': 'wrong', 'newPassword': 'second-password'}).status_code == 400
    assert client.post(change, json={'currentPassword': 'first-password', 'newPassword': 'second-password'}).status_code == 200
    assert asyncio.run(auth._find_verified_users(login, 'second-password', None))
    raw.identity_connector_policies.insert_one({'_id': 'one', 'allow_password_login': False})
    assert not asyncio.run(auth._find_verified_users(login, 'second-password', None))


def test_active_sso_session_can_enroll_days_later(account):
    raw, _, client = account
    raw.end_user_sessions.update_one({}, {'$set': {'created_at': datetime.utcnow() - timedelta(days=3)}})
    assert client.get('/auth/password/status').json()['data']['mode'] == 'setup'
    assert client.post('/auth/password/setup', json={'loginName': 'demo', 'newPassword': 'test-password'}).status_code == 200


def test_expired_session_cannot_enroll(account):
    raw, _, client = account
    raw.end_user_sessions.update_one({}, {'$set': {'expires_at': datetime.utcnow() - timedelta(seconds=1)}})
    assert client.post('/auth/password/setup', json={'newPassword': 'test-password'}).status_code == 401
    assert 'password_hash' not in raw.end_users.find_one()


@pytest.mark.parametrize('reason', ['disabled', 'unbound', 'partial', 'local', 'indirect'])
def test_enrollment_denied(account, reason):
    raw, user, client = account
    if reason == 'disabled':
        raw.identity_connector_policies.insert_one({'_id': 'one', 'allow_password_login': False})
    if reason == 'unbound':
        raw.user_identities.delete_many({})
    if reason == 'partial':
        raw.end_users.update_one(user, {'$set': {'password_salt': 'existing'}})
    if reason == 'local':
        raw.end_users.update_one(user, {'$set': {'source': 'local'}})
    if reason == 'indirect':
        raw.end_user_sessions.update_one({}, {'$unset': {'sso_connector_id': ''}})
    response = client.post('/auth/password/setup', json={'newPassword': 'test-password'})
    assert response.status_code in (403, 409)
    assert 'password_hash' not in raw.end_users.find_one()


def test_sign_in_name_conflicts_and_admin_isolation(account):
    raw, user, client = account
    raw.end_users.insert_one({'main_id': 'one', 'login_name': 'employee'})
    raw.admin_accounts.insert_one({'main_id': 'one', 'username': 'admin'})
    raw.end_users.insert_one({'main_id': 'one', 'password_login': 'reserved'})
    for name in ('employee', 'ADMIN', 'Reserved', 'bad name', ''):
        response = client.post('/auth/password/setup', json={'loginName': name, 'newPassword': 'test-password'})
        assert response.status_code in (400, 409)
    assert client.post('/auth/password/setup', json={'loginName': 'TestUser', 'newPassword': 'test-password'}).is_success
    row = raw.end_users.find_one({'_id': user['_id']})
    assert row['password_login'] == 'testuser' and 'login_name' not in row


@pytest.mark.parametrize('case', ['success', 'unbound', 'expired', 'disabled', 'reassigned', 'changed'])
def test_recovery_requires_live_binding_and_single_use(account, case):
    from app.services.password_recovery import issue_reset_ticket
    raw, user, client = account
    assert client.post('/auth/password/setup', json={'loginName': 'alice', 'newPassword': 'first-password'}).is_success
    principal = SimpleNamespace(provider='wecom', provider_user_id='external-one')
    grant = asyncio.run(issue_reset_ticket(account_password.get_db(), raw.identity_connectors.find_one(), principal))
    assert grant['login'] == 'alice'
    if case == 'unbound':
        raw.user_identities.delete_many({})
    if case == 'reassigned':
        raw.user_identities.update_one({}, {'$set': {'user_id': str(ObjectId())}})
    if case == 'disabled':
        raw.identity_connector_policies.insert_one({'_id': 'one', 'allow_password_login': False})
    if case == 'expired':
        raw.connector_oauth_states.update_one({}, {'$set': {'expires_at': datetime.utcnow() - timedelta(minutes=1)}})
    if case == 'changed':
        raw.end_users.update_one({}, {'$set': {'password_salt': 'changed'}})
    payload = {'ticket': grant['ticket'], 'newPassword': 'new-password'}
    response = client.post('/auth/password/reset', json=payload)
    assert response.status_code == (200 if case == 'success' else 403)
    assert client.post('/auth/password/reset', json=payload).status_code == 403
    if case == 'success':
        assert asyncio.run(auth._find_verified_users('alice', 'new-password', None))
        assert not asyncio.run(auth._find_verified_users('alice', 'first-password', None))


@pytest.mark.parametrize('provider', ['wecom', 'feishu', 'dingtalk'])
def test_reset_exchange_requires_matching_provider_and_never_creates_session(account, monkeypatch, provider):
    from app.api.endpoints import sso_connectors
    from app.connectors import store
    from app.connectors.models import ExternalPrincipal

    raw, user, client = account
    assert client.post('/auth/password/setup', json={'loginName': 'alice', 'newPassword': 'first-password'}).is_success
    for collection in (raw.user_identities, raw.identity_connectors):
        collection.update_many({}, {'$set': {'provider': provider}})
    raw.end_users.update_many({}, {'$set': {'source': provider}})
    db = account_password.get_db()
    db['system_bootstrap'] = SimpleNamespace(find_one=AsyncMock(return_value={'completed': True}))
    monkeypatch.setattr(store, 'get_db', lambda: db)
    monkeypatch.setattr(sso_connectors, 'get_db', lambda: db)
    monkeypatch.setattr(sso_connectors, 'load_tenant_policy', AsyncMock(return_value={}))
    mint = AsyncMock()
    monkeypatch.setattr(sso_connectors, 'mint_sso_session', mint)
    adapter = SimpleNamespace(
        build_authorize_url=lambda connector, uri, state: 'https://id.example/auth',
        exchange_code=AsyncMock(return_value=ExternalPrincipal(provider, 'external-one', 'Employee')),
    )
    monkeypatch.setattr(sso_connectors.runtime_connector_registry, 'get_sso', lambda _: adapter)
    client.app.include_router(sso_connectors.router)
    state = client.get('/auth/sso/c/authorize?purpose=reset').json()['data']['state']
    assert state.startswith('reset_')
    payload = {'state': state, 'code': 'verified'}
    result = client.post('/auth/sso/exchange', json=payload).json()
    assert result['data']['passwordRecovery']['login'] == 'alice'
    assert 'token' not in result['data']
    assert client.post('/auth/sso/exchange', json=payload).json()['code'] != 0
    adapter.exchange_code.return_value = ExternalPrincipal(provider, 'another-user', 'Employee')
    payload['state'] = client.get('/auth/sso/c/authorize?purpose=reset').json()['data']['state']
    assert client.post('/auth/sso/exchange', json=payload).status_code == 403
    mint.assert_not_awaited()
