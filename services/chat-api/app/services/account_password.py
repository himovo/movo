"""Authenticated password rotation for local account credentials."""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta
from fastapi import HTTPException
from pymongo import ReturnDocument
from app.core.end_user_auth import hash_password, verify_password


async def change_account_password(db, user: dict, old_password: str, new_password: str) -> None:
    now = datetime.utcnow()
    if user.get('source', 'local') not in ('', 'local') or not user.get('password_hash') or not user.get('password_salt'):
        raise HTTPException(400, 'password_change_unavailable')
    locked = user.get('password_change_locked_until')
    if locked and locked > now:
        raise HTTPException(429, 'password_change_locked')
    if locked:
        await db['end_users'].update_one(
            {'_id': user['_id'], 'password_change_locked_until': locked},
            {'$set': {'password_change_failures': 0}, '$unset': {'password_change_locked_until': ''}},
        )
    valid = await asyncio.to_thread(verify_password, old_password, user['password_hash'], user['password_salt'])
    if not valid:
        updated = await db['end_users'].find_one_and_update(
            {'_id': user['_id']}, {'$inc': {'password_change_failures': 1}}, return_document=ReturnDocument.AFTER,
        )
        if updated and updated.get('password_change_failures', 0) >= 5:
            await db['end_users'].update_one({'_id': user['_id']}, {'$set': {'password_change_locked_until': now + timedelta(minutes=10)}})
        raise HTTPException(400, 'current_password_incorrect')
    if old_password == new_password:
        raise HTTPException(400, 'password_unchanged')
    old_credentials = {'password_hash': user['password_hash'], 'password_salt': user['password_salt']}
    # Only rotate copied credentials of the same login identity, never arbitrary tenant users.
    identity = {'login_name': user['login_name']} if user.get('login_name') else {'_id': user['_id']}
    linked = await db['end_users'].find({**identity, **old_credentials, 'status': 'active'}).to_list(length=1000)
    ids = [row['_id'] for row in linked]
    if user['_id'] not in ids:
        ids.append(user['_id'])
    password_hash, password_salt = await asyncio.to_thread(hash_password, new_password)
    update = {'$set': {'password_hash': password_hash, 'password_salt': password_salt, 'updated_at': now, 'password_change_failures': 0}, '$unset': {'password_change_locked_until': ''}}
    # Compare-and-set prevents a concurrent rotation from overwriting a newer password.
    result = await db['end_users'].update_one({'_id': user['_id'], **old_credentials}, update)
    if not result.matched_count:
        raise HTTPException(409, 'password_change_conflict')
    try:
        await db['end_users'].update_many({'_id': {'$in': ids}, **old_credentials}, update)
        if user.get('login_name'):
            await db['admin_accounts'].update_many({
                'username': user['login_name'], 'main_id': {'$in': [row.get('main_id') for row in linked]}, **old_credentials,
            }, update)
    finally:
        # Revoke sessions even if a downstream synchronization fails after rotation.
        user_ids = [str(value) for value in ids]
        await db['end_user_sessions'].update_many({
            'status': 'active', '$or': [{'user_id': {'$in': user_ids}}, {'available_tenants.userId': {'$in': user_ids}}],
        }, {'$set': {'status': 'revoked', 'updated_at': now}})
        if user.get('login_name'):
            await db['admin_sessions'].update_many({'username': user['login_name'], 'status': 'active'}, {'$set': {'status': 'revoked', 'updated_at': now}})
