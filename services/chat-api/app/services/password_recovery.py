"""Single-use password recovery after fresh verification of an existing SSO binding."""
import asyncio
import hashlib
import secrets
from datetime import datetime, timedelta

from bson import ObjectId
from fastapi import HTTPException

from app.connectors.models import OAUTH_STATE_COLLECTION, USER_IDENTITY_COLLECTION, CONNECTOR_COLLECTION
from app.core.end_user_auth import verify_password
from app.services.account_password import rotate_verified_password
from app.services.initial_password import SSO_SOURCES, sign_in_name, password_allowed


def denied():
    return HTTPException(403, 'password_recovery_denied')


def ticket_id(ticket):
    return 'password:' + hashlib.sha256(ticket.encode()).hexdigest()


async def bound_user(db, binding):
    row = await db[USER_IDENTITY_COLLECTION].find_one(binding)
    if not row or not ObjectId.is_valid(row['user_id']):
        raise denied()
    user = await db['end_users'].find_one({
        '_id': ObjectId(row['user_id']), 'main_id': binding['main_id'],
        'source': binding['provider'], 'status': 'active',
    })
    if not user or not user.get('password_hash') or not user.get('password_salt'):
        raise denied()
    if not await password_allowed(db, binding['main_id']):
        raise denied()
    return user


async def issue_reset_ticket(db, connector, principal):
    provider = connector['provider']
    if provider not in SSO_SOURCES or not principal.provider_user_id or principal.provider != provider:
        raise denied()
    # No provisioning, matching on email/phone, or cross-tenant linking during recovery.
    binding = {'main_id': connector['main_id'], 'connector_id': str(connector['_id']),
               'provider': provider, 'provider_user_id': principal.provider_user_id, 'bind_status': 'bound'}
    user = await bound_user(db, binding)
    ticket = secrets.token_urlsafe(32)
    await db[OAUTH_STATE_COLLECTION].insert_one({
        'state': ticket_id(ticket), 'purpose': 'password_ticket', 'binding': binding,
        'user_id': str(user['_id']), 'salt': user['password_salt'],
        'expires_at': datetime.utcnow() + timedelta(minutes=10),
    })
    return {'ticket': ticket, 'login': sign_in_name(user)}


async def reset_password(db, ticket, password):
    proof = await db[OAUTH_STATE_COLLECTION].find_one_and_delete({
        'state': ticket_id(ticket), 'purpose': 'password_ticket', 'expires_at': {'$gt': datetime.utcnow()},
    })
    if not proof:
        raise denied()
    binding = proof['binding']
    connector = await db[CONNECTOR_COLLECTION].find_one({
        '_id': binding['connector_id'], 'main_id': binding['main_id'], 'provider': binding['provider'],
        'enabled': True, 'sso.enabled': True,
    })
    if not connector:
        raise denied()
    user = await bound_user(db, {**binding, 'user_id': proof['user_id']})
    if user['password_salt'] != proof['salt']:
        raise denied()
    if await asyncio.to_thread(verify_password, password, user['password_hash'], user['password_salt']):
        raise HTTPException(400, 'password_unchanged')
    await rotate_verified_password(db, user, password)
    return sign_in_name(user)
