import asyncio
from unittest.mock import AsyncMock
from bson import ObjectId
from app.api.routes import traffic_allocations as routes


def test_restore_only_removes_this_member_policy(monkeypatch):
    uid = str(ObjectId())
    db = {key: AsyncMock() for key in (routes.USER_COLLECTION, routes.USER_QUOTA_POLICY_COLLECTION, routes.USER_QUOTA_LOG_COLLECTION)}
    db[routes.USER_COLLECTION].find_one.return_value = {'_id': ObjectId(uid)}
    policies = db[routes.USER_QUOTA_POLICY_COLLECTION]
    policies.find_one.return_value = {'quota_tokens':100}
    policies.find_one_and_delete.return_value = {'quota_tokens':100}
    monkeypatch.setattr(routes, 'get_db', lambda: db)
    monkeypatch.setattr(routes, 'ensure_org_quota_policy', AsyncMock(return_value={'total_tokens':1000}))
    monkeypatch.setattr(routes, 'ensure_default_user_policy', AsyncMock(return_value={'quota_tokens':200}))
    payload = routes.UserPolicyPayload(userId=uid, quotaTokens="default")
    asyncio.run(routes.update_user_policy(uid, payload, {'main_id':'tenant'}))
    policies.find_one_and_delete.assert_awaited_once_with({'main_id':'tenant','scope_type':'user','scope_id':uid})
    policies.update_one.assert_not_awaited()
    assert db[routes.USER_QUOTA_LOG_COLLECTION].insert_one.call_args.args[0]['action'] == 'restore_default'
