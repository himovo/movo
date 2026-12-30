"""Read a single organization snapshot and aggregate each distinct period once."""
import os
from collections import defaultdict

from app.core import quota_policy as policy


async def summaries(main_id, users):
    if not users:
        return {}
    db = policy.get_db()
    enterprise = {str(u["_id"]): u for u in users if policy.is_enterprise(u)}
    ids = list(enterprise)
    org = await db[policy.ORG_COLLECTION].find_one({"main_id": main_id}) or {}
    result = {str(u["_id"]): policy.personal_summary(main_id, org, u)
              for u in users if not policy.is_enterprise(u)}
    if not ids:
        return result
    org_policy = await policy.ensure_org_quota_policy(main_id, org_total_points=int(org.get("total_points") or 0))
    period = org_policy.get("period") or "monthly"
    tz = policy.normalize_timezone(org_policy.get("timezone"))
    start, end = policy.period_window(period, tz)
    org_used = await policy.sum_usage(main_id, start_at=start, end_at=end)
    policies = {}
    cursor = db[policy.USER_QUOTA_POLICY_COLLECTION].find(
        {"main_id": main_id, "scope_type": "user", "scope_id": {"$in": ids}}
    ).sort([("priority", -1), ("updated_at", -1)])
    async for row in cursor:
        policies.setdefault(row["scope_id"], row)
    default = await policy.ensure_default_user_policy(main_id, period=period) if len(policies) < len(ids) else {}
    groups = defaultdict(list)
    for uid in ids:
        groups[policy.normalize_period(policies.get(uid, default).get("period") or period)].append(uid)
    extra = await _totals(db[policy.USER_QUOTA_OVERRIDE_COLLECTION], {
        "main_id": main_id, "user_id": {"$in": ids}, "status": "active",
        "$or": [{"expires_at": {"$exists": False}}, {"expires_at": None}, {"expires_at": {"$gt": policy.utc_now()}}],
    }, "extra_tokens") if os.getenv("MOVO_APPLY_QUOTA_OVERRIDES", "0") == "1" else {}
    for window, members in groups.items():
        since, until = (start, end) if window == period else policy.period_window(window, tz)
        used = await _totals(db[policy.TOKEN_USAGE_COLLECTION], {
            "main_id": main_id, "user_id": {"$in": members}, "status": {"$ne": "failed"},
            "created_at": {"$gte": since, "$lt": until},
        }, "total_tokens")
        for uid in members:
            item = policy.enterprise_summary(main_id, org, enterprise[uid], org_policy, policies.get(uid, default),
                                             org_used, used.get(uid, 0), extra.get(uid, 0), until)
            if policy._quota_adjuster is not None:
                item = await policy._quota_adjuster(db, main_id, uid, item, org_policy, policies.get(uid, default), start, end)
            item["customQuota"] = uid in policies
            result[uid] = item
    return result


async def _totals(collection, match, field):
    cursor = collection.aggregate([{"$match": match}, {"$group": {
        "_id": "$user_id", "amount": {"$sum": {"$ifNull": ["$" + field, 0]}}
    }}])
    return {row["_id"]: int(row["amount"]) async for row in cursor}
