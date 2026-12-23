"""Enrollment of an independent MOVO credential for a bound enterprise identity."""
import asyncio
import re
from datetime import datetime

from fastapi import HTTPException
from pymongo.errors import DuplicateKeyError

from app.connectors.models import POLICY_COLLECTION, USER_IDENTITY_COLLECTION
from app.core.end_user_auth import hash_password

SSO_SOURCES = {'wecom', 'feishu', 'dingtalk'}


async def password_allowed(db, main_id: str) -> bool:
    policy = await db[POLICY_COLLECTION].find_one({'_id': main_id}, {'allow_password_login': 1})
    return bool((policy or {}).get('allow_password_login', True))


def sign_in_name(user: dict) -> str:
    for key in ('login_name', 'password_login', 'email', 'mobile'):
        value = str(user.get(key) or '').strip()
        if 0 < len(value) <= 64:
            return value
    return ''


async def choose_login(db, user: dict, requested: str) -> str:
    existing = user.get('login_name') or user.get('password_login')
    if existing:
        if requested and requested != existing:
            raise HTTPException(409, 'login_fixed')
        return existing
    name = requested.strip().lower()
    if not re.fullmatch(r'[a-z0-9][a-z0-9._+@-]{2,63}', name):
        raise HTTPException(400, 'login_invalid')
    exact = re.compile('^' + re.escape(name) + '$', re.I)
    collision = await db['end_users'].find_one({
        '_id': {'$ne': user['_id']}, 'main_id': user['main_id'],
        '$or': [{'login_name': exact}, {'email': exact}, {'password_login': name}],
    }, {'_id': 1})
    if collision or await db['admin_accounts'].find_one({'main_id': user['main_id'], 'username': exact}, {'_id': 1}):
        raise HTTPException(409, 'login_taken')
    return name


async def password_status(db, resolved: dict) -> dict:
    user, session = resolved['user'], resolved['session']
    source = user.get('source', 'local')
    if source not in SSO_SOURCES:
        return {'mode': 'change' if source in ('', 'local') else 'unavailable'}
    main_id = resolved['main_id']
    if not await password_allowed(db, main_id):
        return {'mode': 'disabled'}
    if user.get('password_hash') or user.get('password_salt'):
        if not (user.get('password_hash') and user.get('password_salt')):
            return {'mode': 'unavailable'}
        linked = await db[USER_IDENTITY_COLLECTION].find_one({
            'main_id': main_id, 'user_id': str(user['_id']), 'provider': source, 'bind_status': 'bound',
        }, {'connector_id': 1})
        return {'mode': 'change', 'login': sign_in_name(user),
                'resetConnectorId': (linked or {}).get('connector_id', '')}
    connector = session.get('sso_connector_id')
    if not connector:
        return {'mode': 'reauth'}
    binding = await db[USER_IDENTITY_COLLECTION].find_one({
        'main_id': main_id, 'user_id': str(user['_id']), 'connector_id': connector,
        'provider': source, 'bind_status': 'bound',
    }, {'_id': 1})
    if not binding:
        return {'mode': 'unavailable'}
    return {'mode': 'setup', 'login': sign_in_name(user),
            'chooseLogin': not (user.get('login_name') or user.get('password_login'))}


async def set_initial_password(db, resolved: dict, password: str, requested: str = '') -> str:
    status = await password_status(db, resolved)
    if status['mode'] == 'change':
        raise HTTPException(409, 'password_change_conflict')
    if status['mode'] != 'setup':
        raise HTTPException(403, 'password_setup_' + status['mode'])
    user = resolved['user']
    login = await choose_login(db, user, requested)
    digest, salt = await asyncio.to_thread(hash_password, password)
    now = datetime.utcnow()
    values = {'password_hash': digest, 'password_salt': salt, 'updated_at': now, 'password_change_failures': 0}
    if status['chooseLogin']:
        # login_name also links administrator roles and tenant memberships.
        values['password_login'] = login
    # Missing credentials are never evidence of a shared account across tenants.
    selector = {
        '_id': user['_id'], 'main_id': resolved['main_id'], 'status': 'active', 'source': user['source'],
        'login_name': user.get('login_name'), 'password_login': user.get('password_login'),
        'password_hash': {'$in': [None, '']}, 'password_salt': {'$in': [None, '']},
    }
    try:
        result = await db['end_users'].update_one(selector, {
            '$set': values, '$unset': {'password_change_locked_until': ''},
        })
    except DuplicateKeyError as exc:
        raise HTTPException(409, 'login_taken') from exc
    if not result.matched_count:
        raise HTTPException(409, 'password_change_conflict')
    uid = str(user['_id'])
    await db['end_user_sessions'].update_many({
        'status': 'active', '$or': [{'user_id': uid}, {'available_tenants.userId': uid}],
    }, {'$set': {'status': 'revoked', 'updated_at': now}})
    return login
